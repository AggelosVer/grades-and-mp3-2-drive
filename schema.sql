CREATE TABLE IF NOT EXISTS exams (
	id INT AUTO_INCREMENT PRIMARY KEY,
	student_name VARCHAR(255) NOT NULL,
	student_code VARCHAR(100) NOT NULL,
	grade DECIMAL(5,2) NOT NULL,
	grade_behavior DECIMAL(5,2) NULL,
	grade_accent DECIMAL(5,2) NULL,
	grade_fluency DECIMAL(5,2) NULL,
	grade_content DECIMAL(5,2) NULL,
	drive_file_id VARCHAR(128) NOT NULL,
	drive_folder_id VARCHAR(128) NOT NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_exams_student_code ON exams(student_code);



