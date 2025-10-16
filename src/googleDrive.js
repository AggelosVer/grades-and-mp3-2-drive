const { google } = require('googleapis');

function createAuthClient() {
	const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
	let privateKey = process.env.GOOGLE_PRIVATE_KEY;
	if (!clientEmail || !privateKey) {
		throw new Error('Missing Google service account credentials');
	}
	// Support escaped newlines in env
	privateKey = privateKey.replace(/\\n/g, '\n');

	const jwtOptions = {
		email: clientEmail,
		key: privateKey,
		scopes: ['https://www.googleapis.com/auth/drive.file']
	};

	// Optional domain-wide delegation impersonation
	if (process.env.GOOGLE_IMPERSONATE_SUBJECT) {
		jwtOptions.subject = process.env.GOOGLE_IMPERSONATE_SUBJECT;
	}

	const auth = new google.auth.JWT(jwtOptions);
	return auth;
}

function getDrive() {
	const auth = createAuthClient();
	return google.drive({ version: 'v3', auth });
}

function buildStudentFolderName(studentName, studentCode) {
	const safeName = String(studentName || '').trim().replace(/[\\/:*?"<>|]+/g, '-');
	const safeCode = String(studentCode || '').trim().replace(/[\\/:*?"<>|]+/g, '-');
	return `${safeName}_${safeCode}`;
}

async function ensureStudentFolder(studentName, studentCode) {
	const drive = getDrive();
	const parentId = process.env.DRIVE_ROOT_FOLDER_ID;
	if (!parentId) {
		throw new Error('Missing DRIVE_ROOT_FOLDER_ID in env');
	}
	const folderName = buildStudentFolderName(studentName, studentCode);

	// Try to find existing folder in root by name
	const q = [
		`name = '${folderName.replace(/'/g, "\\'")}'`,
		"mimeType = 'application/vnd.google-apps.folder'",
		`'${parentId}' in parents`,
		'trashed = false'
	].join(' and ');
	const list = await drive.files.list({ q, fields: 'files(id, name)' });
	if (list.data.files && list.data.files.length > 0) {
		return list.data.files[0].id;
	}

	// Create the folder
	const createRes = await drive.files.create({
		requestBody: {
			name: folderName,
			mimeType: 'application/vnd.google-apps.folder',
			parents: [parentId]
		},
		fields: 'id, name'
	});
	return createRes.data.id;
}

async function uploadBufferToFolder(buffer, filename, mimeType, folderId) {
    const drive = getDrive();
    const { Readable } = require('stream');
    const bodyStream = Readable.from(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer));
    const fileRes = await drive.files.create({
        requestBody: {
            name: filename,
            parents: [folderId]
        },
        media: {
            mimeType,
            body: bodyStream
        },
        fields: 'id, name, webViewLink, webContentLink'
    });
    return fileRes.data;
}

module.exports = {
	ensureStudentFolder,
	uploadBufferToFolder,
	verifyRootFolderAccess: async function verifyRootFolderAccess() {
		const drive = getDrive();
		const rootId = process.env.DRIVE_ROOT_FOLDER_ID;
		if (!rootId) {
			throw new Error('Missing DRIVE_ROOT_FOLDER_ID in env');
		}
		const res = await drive.files.get({ fileId: rootId, fields: 'id, name, mimeType' });
		return res.data;
	}
};


