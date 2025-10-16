const express = require('express');
const path = require('path');
const dotenv = require('dotenv');
const multer = require('multer');
const drive = require('./googleDrive');
const oauth = require('./oauth');
const ExcelJS = require('exceljs');
const fs = require('fs');

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

const upload = multer({
	// Keep in memory to upload directly to Drive
	storage: multer.memoryStorage(),
	limits: { fileSize: 200 * 1024 * 1024 } // 200MB max
});

app.get('/health', (req, res) => {
	res.json({ status: 'ok' });
});

// Sample route that pings DB (optional; real query wired in routes/db below)
app.get('/', (req, res) => {
	res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Basic DB test route
// Students list endpoint (reads from data/students.json)
app.get('/students', (req, res) => {
	try {
		const studentsPath = path.join(__dirname, '..', 'data', 'students.json');
		if (!fs.existsSync(studentsPath)) {
			return res.json([]);
		}
		const raw = fs.readFileSync(studentsPath, 'utf-8');
		const data = JSON.parse(raw || '[]');
		res.json(Array.isArray(data) ? data : []);
	} catch (e) {
		res.status(500).json({ error: e.message });
	}
});

// Env check without exposing secrets
app.get('/config/check', (req, res) => {
	const present = key => Boolean(process.env[key] && String(process.env[key]).length > 0);
	res.json({
		PORT: present('PORT'),
		DB_HOST: present('DB_HOST'),
		DB_PORT: present('DB_PORT'),
		DB_USER: present('DB_USER'),
		DB_PASSWORD: present('DB_PASSWORD'),
		DB_NAME: present('DB_NAME'),
		GOOGLE_CLIENT_EMAIL: present('GOOGLE_CLIENT_EMAIL'),
		GOOGLE_PRIVATE_KEY: present('GOOGLE_PRIVATE_KEY'),
		DRIVE_ROOT_FOLDER_ID: present('DRIVE_ROOT_FOLDER_ID'),
		GOOGLE_IMPERSONATE_SUBJECT: present('GOOGLE_IMPERSONATE_SUBJECT')
	});
});

// Google Drive root access verification
app.get('/google/check', async (req, res) => {
	try {
		// Prefer OAuth check if connected
		if (oauth.hasTokens()) {
			const d = oauth.getDrive();
			const rootId = process.env.DRIVE_ROOT_FOLDER_ID;
			if (!rootId) return res.status(400).json({ ok: false, error: 'Missing DRIVE_ROOT_FOLDER_ID' });
			const info = await d.files.get({ fileId: rootId, fields: 'id, name, mimeType' });
			return res.json({ ok: true, root: info.data, using: 'oauth' });
		}
		const info = await drive.verifyRootFolderAccess();
		res.json({ ok: true, root: info, using: 'service_account' });
	} catch (error) {
		res.status(500).json({ ok: false, error: error.message });
	}
});

// OAuth routes
app.get('/google/status', (req, res) => {
	res.json({ oauthConnected: oauth.hasTokens() });
});

app.get('/google/login', (req, res) => {
	try {
		const url = oauth.getAuthUrl();
		res.redirect(url);
	} catch (e) {
		res.status(500).json({ error: e.message });
	}
});

app.get('/oauth2/callback', async (req, res) => {
	try {
		const code = req.query.code;
		if (!code) return res.status(400).send('Missing code');
		await oauth.setTokensFromCode(code);
		res.send('Google connected. You can now upload.');
	} catch (e) {
		res.status(500).json({ error: e.message });
	}
});

// Simple HTML form to upload exam
app.get('/upload', (req, res) => {
	res.setHeader('Content-Type', 'text/html');
	res.send(`<!doctype html>
	<html>
	<head><meta charset="utf-8"><title>Upload Exam</title></head>
	<body>
	<h1>Upload Speaking Exam</h1>
	<form method="post" action="/exams/upload" enctype="multipart/form-data">
		<label>Student Name <input name="studentName" required></label><br/>
		<label>Student Code <input name="studentCode" required></label><br/>
		<label>Grade <input name="grade" type="number" step="0.1" min="0" max="100" required></label><br/>
		<label>MP3 File <input name="file" type="file" accept="audio/mpeg" required></label><br/>
		<button type="submit">Upload</button>
	</form>
	</body>
	</html>`);
});

// Handle upload: save metadata to DB and upload file to Drive
app.post('/exams/upload', upload.single('file'), async (req, res) => {
	try {
		const { studentName, studentCode, grade, grade_behavior, grade_accent, grade_fluency, grade_content } = req.body;
		if (!req.file) {
			return res.status(400).json({ error: 'Missing MP3 file' });
		}
		if (!studentName || !studentCode || typeof grade === 'undefined') {
			return res.status(400).json({ error: 'Missing required fields' });
		}

		let folderId;
		if (oauth.hasTokens()) {
			const d = oauth.getDrive();
			const parentId = process.env.DRIVE_ROOT_FOLDER_ID;
			if (!parentId) return res.status(400).json({ error: 'Missing DRIVE_ROOT_FOLDER_ID' });
			const folderName = `${String(studentName).trim().replace(/[\\/:*?"<>|]+/g, '-')}_${String(studentCode).trim().replace(/[\\/:*?"<>|]+/g, '-')}`;
			const q = [
				`name = '${folderName.replace(/'/g, "\\'")}'`,
				"mimeType = 'application/vnd.google-apps.folder'",
				`'${parentId}' in parents`,
				'trashed = false'
			].join(' and ');
			const list = await d.files.list({ q, fields: 'files(id, name)' });
			if (list.data.files && list.data.files.length > 0) {
				folderId = list.data.files[0].id;
			} else {
				const created = await d.files.create({
					requestBody: { name: folderName, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] },
					fields: 'id, name'
				});
				folderId = created.data.id;
			}
		} else {
			folderId = await drive.ensureStudentFolder(studentName, studentCode);
		}
		let uploaded;
		try {
			// Try OAuth first if available
			if (oauth.hasTokens()) {
				const oauthDrive = oauth.getDrive();
				uploaded = await oauthDrive.files.create({
					requestBody: { name: req.file.originalname || `${studentName}_${studentCode}.mp3`, parents: [folderId] },
					media: { mimeType: req.file.mimetype || 'audio/mpeg', body: require('stream').Readable.from(req.file.buffer) },
					fields: 'id, name'
				});
				uploaded = uploaded.data;
			} else {
				uploaded = await drive.uploadBufferToFolder(
			req.file.buffer,
			req.file.originalname || `${studentName}_${studentCode}.mp3`,
			req.file.mimetype || 'audio/mpeg',
			folderId
				);
			}
		} catch (uploadErr) {
			return res.status(500).json({ error: uploadErr.message });
		}

		// Generate Excel with grades
		const workbook = new ExcelJS.Workbook();
		const sheet = workbook.addWorksheet('Grades');
		sheet.columns = [
			{ header: 'Student Name', key: 'name', width: 30 },
			{ header: 'Student Code', key: 'code', width: 20 },
			{ header: 'Total Grade', key: 'total', width: 15 },
			{ header: 'Behavior', key: 'behavior', width: 12 },
			{ header: 'Accent', key: 'accent', width: 12 },
			{ header: 'Fluency', key: 'fluency', width: 12 },
			{ header: 'Content', key: 'content', width: 12 }
		];
		sheet.addRow({
			name: studentName,
			code: studentCode,
			total: Number(grade),
			behavior: grade_behavior ? Number(grade_behavior) : null,
			accent: grade_accent ? Number(grade_accent) : null,
			fluency: grade_fluency ? Number(grade_fluency) : null,
			content: grade_content ? Number(grade_content) : null
		});
		const excelBuffer = await workbook.xlsx.writeBuffer();

		// Upload Excel
		let excelUploaded;
		if (oauth.hasTokens()) {
			const oauthDrive = oauth.getDrive();
			const stream = require('stream').Readable.from(Buffer.from(excelBuffer));
			const resp = await oauthDrive.files.create({
				requestBody: { name: `${studentName}_${studentCode}_grades.xlsx`, parents: [folderId] },
				media: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: stream },
				fields: 'id, name'
			});
			excelUploaded = resp.data;
		} else {
			excelUploaded = await drive.uploadBufferToFolder(
				Buffer.from(excelBuffer),
				`${studentName}_${studentCode}_grades.xlsx`,
				'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				folderId
			);
		}


		res.json({
			ok: true,
			driveFileId: uploaded.id,
			driveFolderId: folderId,
			excelFileId: excelUploaded.id
		});
	} catch (error) {
		console.error(error);
		res.status(500).json({ error: error.message });
	}
});

app.listen(port, () => {
	console.log(`Server listening on port ${port}`);
});


