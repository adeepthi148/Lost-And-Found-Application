const express = require('express');
const cors = require('cors');
require('dotenv').config();

const nodemailer = require('nodemailer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const db = require('./db');
const bcrypt = require('bcryptjs');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const adminSessions = new Map();

// ======================================================
// ADMIN AUTHENTICATION MIDDLEWARE
// ======================================================

function verifyAdmin(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            message: 'Admin authentication required.'
        });
    }

    const token = authHeader.split(' ')[1];
    const adminId = adminSessions.get(token);

    if (!adminId) {
        return res.status(403).json({
            message: 'Invalid or expired admin session. Please log in again.'
        });
    }

    req.adminId = adminId;
    next();
}

// ======================================================
// MIDDLEWARE
// ======================================================

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, '..')));
const uploadFolder = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadFolder)) {
    fs.mkdirSync(uploadFolder, { recursive: true });
}

app.use('/uploads', express.static(uploadFolder));

// ======================================================
// EMAIL CONFIGURATION
// ======================================================

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// ======================================================
// PHOTO UPLOAD
// ======================================================

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadFolder);
    },

    filename: (req, file, cb) => {
        const extension = path.extname(file.originalname);
        cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024
    },
    fileFilter: (req, file, cb) => {
        if (!file.mimetype.startsWith('image/')) {
            return cb(new Error('Only image files are allowed.'));
        }

        cb(null, true);
    }
});

function deleteUploadedFile(file) {
    if (file && file.path) {
        fs.unlink(file.path, () => {});
    }
}

// ======================================================
// HELPER FUNCTIONS
// ======================================================

function databaseError(res, err) {
    console.error('Database error:', err.message);

    return res.status(500).json({
        message: 'Database operation failed.'
    });
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// ======================================================
// HOME
// ======================================================

app.get('/', (req, res) => {
    res.send('Lost and Found Backend is Running!');
});

// ======================================================
// TEST
// ======================================================

app.get('/test', (req, res) => {
    res.send('Backend is working successfully!');
});

// ======================================================
// TEST DATABASE
// ======================================================

app.get('/test-db', (req, res) => {
    db.query('SHOW TABLES', (err, result) => {
        if (err) return databaseError(res, err);

        res.json(result);
    });
});

// ======================================================
// STUDENT REGISTRATION
// ======================================================

app.post('/register', (req, res) => {
    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password;

    if (!name || !email || !password) {
        return res.status(400).json({
            message: 'Please fill all fields.'
        });
    }

    if (!isValidEmail(email)) {
        return res.status(400).json({
            message: 'Enter a valid email address.'
        });
    }

    if (password.length < 6) {
        return res.status(400).json({
            message: 'Password must contain at least 6 characters.'
        });
    }

    bcrypt.hash(password, 10, (hashErr, passwordHash) => {
        if (hashErr) {
            return res.status(500).json({
                message: 'Password encryption failed.'
            });
        }

        const sql = `
            INSERT INTO users
            (name, email, password, role)
            VALUES (?, ?, ?, 'USER')
        `;

        db.query(sql, [name, email, passwordHash], (err, result) => {
            if (err) {
                if (err.code === 'ER_DUP_ENTRY') {
                    return res.status(409).json({
                        message: 'Email already registered!'
                    });
                }

                return databaseError(res, err);
            }

            res.status(201).json({
                message: 'Registration successful!',
                user_id: result.insertId
            });
        });
    });
});

// ======================================================
// STUDENT LOGIN
// ======================================================

app.post('/login', (req, res) => {
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password;

    if (!email || !password) {
        return res.status(400).json({
            message: 'Enter email and password.'
        });
    }

    db.query(
        `SELECT user_id, name, email, password, role
         FROM users
         WHERE email = ?`,
        [email],
        (err, result) => {
            if (err) return databaseError(res, err);

            if (result.length === 0) {
                return res.status(401).json({
                    message: 'Email not registered!'
                });
            }

            const user = result[0];

            bcrypt.compare(password, user.password, (compareErr, match) => {
                if (compareErr || !match) {
                    return res.status(401).json({
                        message: 'Invalid email or password!'
                    });
                }

                if (String(user.role).toUpperCase() === 'ADMIN') {
                    return res.status(403).json({
                        message: 'Please use the admin login.'
                    });
                }

                res.json({
                    message: 'Login successful!',
                    user: {
                        user_id: user.user_id,
                        name: user.name,
                        email: user.email
                    }
                });
            });
        }
    );
});

// ======================================================
// REPORT LOST ITEM
// ======================================================

function reportItem(status) {
    return (req, res) => {
        const {
            title,
            category,
            description,
            location,
            item_date,
            contact_email,
            user_id
        } = req.body;

        if (
            !title || !category || !description ||
            !location || !item_date || !contact_email || !user_id
        ) {
            deleteUploadedFile(req.file);

            return res.status(400).json({
                message: 'Please fill all fields.'
            });
        }

        if (!isValidEmail(contact_email)) {
            deleteUploadedFile(req.file);

            return res.status(400).json({
                message: 'Enter a valid contact email.'
            });
        }

        const photo = req.file
            ? 'uploads/' + req.file.filename
            : null;

        const sql = `
            INSERT INTO items
            (
                title,
                category,
                description,
                location,
                status,
                contact_email,
                user_id,
                item_date,
                photo_path
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        db.query(
            sql,
            [
                title.trim(),
                category,
                description.trim(),
                location.trim(),
                status,
                contact_email.trim(),
                user_id,
                item_date,
                photo
            ],
            (err, result) => {
                if (err) {
                    deleteUploadedFile(req.file);
                    return databaseError(res, err);
                }

                res.status(201).json({
                    message: status === 'lost'
                        ? 'Lost item reported successfully!'
                        : 'Found item reported successfully!',
                    item_id: result.insertId,
                    photo_path: photo
                });
            }
        );
    };
}

app.post('/report-lost', upload.single('photo'), reportItem('lost'));
app.post('/report-found', upload.single('photo'), reportItem('found'));

// ======================================================
// GET ALL ITEMS
// ======================================================

app.get('/items', (req, res) => {
    const sql = `
        SELECT
            items.*,
            users.name AS reported_by,

            CASE
                WHEN items.status = 'recovered'
                     AND r.found_item_id = items.id
                    THEN 'RETURNED'

                WHEN items.status = 'recovered'
                    THEN 'RECOVERED'

                ELSE NULL
            END AS recovery_label

        FROM items

        LEFT JOIN users
            ON items.user_id = users.user_id

        LEFT JOIN item_recoveries r
            ON (
                r.lost_item_id = items.id
                OR r.found_item_id = items.id
            )
            AND r.recovery_status = 'recovered'

        ORDER BY items.id DESC
    `;

    db.query(sql, (err, result) => {
        if (err) return databaseError(res, err);

        res.json(result);
    });
});

// ======================================================
// LINK LOST AND FOUND REPORTS
// ======================================================

app.post('/recoveries/link', (req, res) => {
    const {
        lost_item_id,
        found_item_id,
        user_id
    } = req.body;

    if (!lost_item_id || !found_item_id || !user_id) {
        return res.status(400).json({
            message: 'Lost report, found report and user ID are required.'
        });
    }

    if (Number(lost_item_id) === Number(found_item_id)) {
        return res.status(400).json({
            message: 'Select two different reports.'
        });
    }

    db.beginTransaction((transactionErr) => {
        if (transactionErr) return databaseError(res, transactionErr);

        const sql = `
            SELECT id, user_id, status
            FROM items
            WHERE id IN (?, ?)
            FOR UPDATE
        `;

        db.query(sql, [lost_item_id, found_item_id], (err, items) => {
            if (err) {
                return db.rollback(() => databaseError(res, err));
            }

            const lost = items.find(
                item => Number(item.id) === Number(lost_item_id)
            );

            const found = items.find(
                item => Number(item.id) === Number(found_item_id)
            );

            if (!lost || !found) {
                return db.rollback(() => {
                    res.status(404).json({
                        message: 'One or both reports were not found.'
                    });
                });
            }

            if (lost.status !== 'lost' || found.status !== 'found') {
                return db.rollback(() => {
                    res.status(400).json({
                        message: 'Select an active lost report and an active found report.'
                    });
                });
            }

            if (String(lost.user_id) === String(found.user_id)) {
                return db.rollback(() => {
                    res.status(400).json({
                        message: 'The reports must belong to different students.'
                    });
                });
            }

            if (
                String(user_id) !== String(lost.user_id) &&
                String(user_id) !== String(found.user_id)
            ) {
                return db.rollback(() => {
                    res.status(403).json({
                        message: 'You do not own either of these reports.'
                    });
                });
            }

            db.query(
                `SELECT recovery_id
                 FROM item_recoveries
                 WHERE lost_item_id = ?
                 AND found_item_id = ?`,
                [lost_item_id, found_item_id],
                (checkErr, existing) => {
                    if (checkErr) {
                        return db.rollback(() => databaseError(res, checkErr));
                    }

                    if (existing.length > 0) {
                        return db.rollback(() => {
                            res.status(409).json({
                                message: 'These reports are already linked.',
                                recovery_id: existing[0].recovery_id
                            });
                        });
                    }

                    db.query(
                        `INSERT INTO item_recoveries
                         (lost_item_id, found_item_id)
                         VALUES (?, ?)`,
                        [lost_item_id, found_item_id],
                       (insertErr, result) => {
    if (insertErr) {
        return db.rollback(() => databaseError(res, insertErr));
    }

    db.commit((commitErr) => {
        if (commitErr) {
            return db.rollback(() => databaseError(res, commitErr));
        }
    const sendSuccessResponse = () => {
        res.status(201).json({
            message: 'Matching reports linked successfully. Both students can now confirm.',
            recovery_id: result.insertId,
            status: 'pending'
        });
    };

    const detailsSql = `
        SELECT i.title, u.email
        FROM items i
        JOIN users u ON u.user_id = i.user_id
        WHERE i.id = ?
    `;

    db.query(detailsSql, [lost_item_id], (detailsErr, details) => {
        if (detailsErr || details.length === 0) {
            console.error('Notification details lookup failed:', detailsErr);
            return sendSuccessResponse();
        }

        const itemTitle = details[0].title;
        const recipientEmail = details[0].email;

        const notificationTitle = 'Possible Match Found!';
        const notificationMessage =
            `A found report has been linked to your lost item "${itemTitle}". Both students can now confirm the recovery.`;

        const notificationSql = `
            INSERT IGNORE INTO notifications
            (user_id, recovery_id, title, message)
            VALUES (?, ?, ?, ?)
        `;

        db.query(
            notificationSql,
            [lost.user_id, result.insertId, notificationTitle, notificationMessage],
            (notificationErr, notificationResult) => {
                if (notificationErr) {
                    console.error('Notification save failed:', notificationErr);
                    return sendSuccessResponse();
                }

                if (notificationResult.affectedRows === 0) {
                    return sendSuccessResponse();
                }

                transporter.sendMail({
                    from: process.env.EMAIL_USER,
                    to: recipientEmail,
                    subject: 'Lost and Found - Possible Match Found!',
                    text: notificationMessage
                })
                .then(() => {
                    console.log('Match notification email sent to:', recipientEmail);
                    sendSuccessResponse();
                })
                .catch((emailError) => {
                    console.error('Notification email failed:', emailError.message);
                    sendSuccessResponse();
                });
            }
        );
    });
});

                        }
                    );
                }
            );
        });
    });
});

// GET NOTIFICATIONS FOR A STUDENT
app.get('/notifications/:user_id', (req, res) => {
    const userId = Number(req.params.user_id);

    if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({
            message: 'Invalid user ID.'
        });
    }

    const sql = `
        SELECT notification_id, recovery_id, title, message, is_read, created_at
        FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC
    `;

    db.query(sql, [userId], (err, notifications) => {
        if (err) {
            return databaseError(res, err);
        }

        res.json(notifications);
    });
});


// ======================================================
// GET RECOVERY REQUESTS
// ======================================================

app.get('/recoveries', (req, res) => {
    const sql = `
        SELECT
            r.recovery_id,
            r.lost_item_id,
            r.found_item_id,
            r.owner_confirmed,
            r.finder_confirmed,
            r.recovery_status,
            r.created_at,

            -- LOST ITEM DETAILS
            lost.title AS lost_title,
            lost.description AS lost_description,
            lost.category AS lost_category,
            lost.location AS lost_location,
            lost.item_date AS lost_date,
            lost.contact_email AS lost_contact_email,
            lost.photo_path AS lost_photo,
            lost.user_id AS owner_id,
            lost.status AS lost_status,
            owner.name AS lost_reported_by,

            -- FOUND ITEM DETAILS
            found.title AS found_title,
            found.description AS found_description,
            found.category AS found_category,
            found.location AS found_location,
            found.item_date AS found_date,
            found.contact_email AS found_contact_email,
            found.photo_path AS found_photo,
            found.user_id AS finder_id,
            found.status AS found_status,
            finder.name AS found_reported_by

        FROM item_recoveries r

        JOIN items lost
            ON r.lost_item_id = lost.id

        JOIN items found
            ON r.found_item_id = found.id

        LEFT JOIN users owner
            ON lost.user_id = owner.user_id

        LEFT JOIN users finder
            ON found.user_id = finder.user_id

        ORDER BY r.recovery_id DESC
    `;

    db.query(sql, (err, result) => {
        if (err) return databaseError(res, err);

        res.json(result);
    });
});// ======================================================
// TWO-STUDENT RECOVERY CONFIRMATION
// ======================================================

app.put('/recoveries/:id/confirm', (req, res) => {
    const recoveryId = req.params.id;
    const userId = req.body.user_id;

    if (!userId) {
        return res.status(400).json({
            message: 'User ID is required.'
        });
    }

    db.beginTransaction((transactionErr) => {
        if (transactionErr) return databaseError(res, transactionErr);

        const sql = `
            SELECT
                r.recovery_id,
                r.owner_confirmed,
                r.finder_confirmed,
                r.recovery_status,
                r.lost_item_id,
                r.found_item_id,

                lost.user_id AS owner_id,
                found.user_id AS finder_id,

                lost.status AS lost_status,
                found.status AS found_status

            FROM item_recoveries r

            JOIN items lost ON r.lost_item_id = lost.id
            JOIN items found ON r.found_item_id = found.id

            WHERE r.recovery_id = ?
            FOR UPDATE
        `;

        db.query(sql, [recoveryId], (err, rows) => {
            if (err) {
                return db.rollback(() => databaseError(res, err));
            }

            if (rows.length === 0) {
                return db.rollback(() => {
                    res.status(404).json({
                        message: 'Matching reports not found.'
                    });
                });
            }

            const recovery = rows[0];

            if (recovery.recovery_status !== 'pending') {
                return db.rollback(() => {
                    res.status(400).json({
                        message: 'This recovery has already been completed.'
                    });
                });
            }

            let column;
            let confirmationMessage;

            if (String(recovery.owner_id) === String(userId)) {
                column = 'owner_confirmed';
                confirmationMessage = 'You confirmed receiving the item.';
            } else if (String(recovery.finder_id) === String(userId)) {
                column = 'finder_confirmed';
                confirmationMessage = 'You confirmed returning the item.';
            } else {
                return db.rollback(() => {
                    res.status(403).json({
                        message: 'You are not part of this matching pair.'
                    });
                });
            }

            const updateSql = `
                UPDATE item_recoveries
                SET ${column} = 1
                WHERE recovery_id = ?
                AND recovery_status = 'pending'
            `;

            db.query(updateSql, [recoveryId], (updateErr) => {
                if (updateErr) {
                    return db.rollback(() => databaseError(res, updateErr));
                }

                db.query(
                    `SELECT owner_confirmed, finder_confirmed
                     FROM item_recoveries
                     WHERE recovery_id = ?`,
                    [recoveryId],
                    (statusErr, result) => {
                        if (statusErr) {
                            return db.rollback(() => databaseError(res, statusErr));
                        }

                        const bothConfirmed =
                            Number(result[0].owner_confirmed) === 1 &&
                            Number(result[0].finder_confirmed) === 1;

                        if (!bothConfirmed) {
                            return db.commit((commitErr) => {
                                if (commitErr) {
                                    return db.rollback(() => databaseError(res, commitErr));
                                }

                                res.json({
                                    message: confirmationMessage +
                                        ' Waiting for the other student.',
                                    status: 'pending'
                                });
                            });
                        }

                        if (
                            recovery.lost_status !== 'lost' ||
                            recovery.found_status !== 'found'
                        ) {
                            return db.rollback(() => {
                                res.status(400).json({
                                    message: 'One of the reports is no longer active.'
                                });
                            });
                        }

                        db.query(
                            `UPDATE items
                             SET status = 'recovered'
                             WHERE id = ? AND status = 'lost'`,
                            [recovery.lost_item_id],
                            (lostErr, lostResult) => {
                                if (lostErr) {
                                    return db.rollback(() => databaseError(res, lostErr));
                                }

                                if (lostResult.affectedRows !== 1) {
                                    return db.rollback(() => {
                                        res.status(400).json({
                                            message: 'Lost report is no longer active.'
                                        });
                                    });
                                }

                                db.query(
                                    `UPDATE items
                                     SET status = 'recovered'
                                     WHERE id = ? AND status = 'found'`,
                                    [recovery.found_item_id],
                                    (foundErr, foundResult) => {
                                        if (foundErr) {
                                            return db.rollback(() => databaseError(res, foundErr));
                                        }

                                        if (foundResult.affectedRows !== 1) {
                                            return db.rollback(() => {
                                                res.status(400).json({
                                                    message: 'Found report is no longer active.'
                                                });
                                            });
                                        }

                                        db.query(
                                            `UPDATE item_recoveries
                                             SET recovery_status = 'recovered'
                                             WHERE recovery_id = ?`,
                                            [recoveryId],
                                            (recoveryErr) => {
                                                if (recoveryErr) {
                                                    return db.rollback(() => databaseError(res, recoveryErr));
                                                }

                                                db.commit((commitErr) => {
                                                    if (commitErr) {
                                                        return db.rollback(() => databaseError(res, commitErr));
                                                    }

                                                    res.json({
                                                        message: 'Both students confirmed! The lost item is RECOVERED and the found item is RETURNED.',
                                                        status: 'recovered'
                                                    });
                                                });
                                            }
                                        );
                                    }
                                );
                            }
                        );
                    }
                );
            });
        });
    });
});

// ======================================================
// DELETE OWN REPORT
// ======================================================

app.delete('/items/:id', (req, res) => {
    const itemId = req.params.id;
    const userId = req.body.user_id;

    if (!userId) {
        return res.status(400).json({
            message: 'User ID is required.'
        });
    }

    db.beginTransaction((transactionErr) => {
        if (transactionErr) return databaseError(res, transactionErr);

        db.query(
            `SELECT id, photo_path
             FROM items
             WHERE id = ? AND user_id = ?
             FOR UPDATE`,
            [itemId, userId],
            (err, result) => {
                if (err) {
                    return db.rollback(() => databaseError(res, err));
                }

                if (result.length === 0) {
                    return db.rollback(() => {
                        res.status(404).json({
                            message: 'Report not found or you do not own this report.'
                        });
                    });
                }

                const photoPath = result[0].photo_path;

                db.query(
                    `DELETE FROM item_recoveries
                     WHERE lost_item_id = ? OR found_item_id = ?`,
                    [itemId, itemId],
                    (recoveryErr) => {
                        if (recoveryErr) {
                            return db.rollback(() => databaseError(res, recoveryErr));
                        }

                        db.query(
                            'DELETE FROM items WHERE id = ? AND user_id = ?',
                            [itemId, userId],
                            (deleteErr, deleteResult) => {
                                if (deleteErr) {
                                    return db.rollback(() => databaseError(res, deleteErr));
                                }

                                if (deleteResult.affectedRows !== 1) {
                                    return db.rollback(() => {
                                        res.status(404).json({
                                            message: 'Report could not be deleted.'
                                        });
                                    });
                                }

                                db.commit((commitErr) => {
                                    if (commitErr) {
                                        return db.rollback(() => databaseError(res, commitErr));
                                    }

                                    if (photoPath) {
                                        const photoName = path.basename(photoPath);
                                        const fullPath = path.join(uploadFolder, photoName);

                                        fs.unlink(fullPath, (fileErr) => {
                                            if (fileErr && fileErr.code !== 'ENOENT') {
                                                console.error('Photo deletion error:', fileErr.message);
                                            }
                                        });
                                    }

                                    res.json({
                                        message: 'Report deleted permanently!'
                                    });
                                });
                            }
                        );
                    }
                );
            }
        );
    });
});

// ======================================================
// ADMIN LOGIN
// ======================================================

app.post('/admin-login', (req, res) => {
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password;

    if (!email || !password) {
        return res.status(400).json({
            message: 'Enter admin email and password.'
        });
    }

    db.query(
        `SELECT user_id, name, email, password, role
         FROM users
         WHERE email = ?
         AND UPPER(role) = 'ADMIN'`,
        [email],
        (err, result) => {
            if (err) return databaseError(res, err);

            if (result.length === 0) {
                return res.status(401).json({
                    message: 'Admin account not found.'
                });
            }

            const admin = result[0];

            bcrypt.compare(password, admin.password, (compareErr, match) => {
                if (compareErr || !match) {
                    return res.status(401).json({
                        message: 'Invalid admin password.'
                    });
                }

                const token = crypto.randomBytes(32).toString('hex');
                adminSessions.set(token, admin.user_id);

                res.json({
                    message: 'Admin login successful!',
                    token,
                    admin: {
                        admin_id: admin.user_id,
                        name: admin.name,
                        email: admin.email,
                        role: admin.role
                    }
                });
            });
        }
    );
});

// ======================================================
// ADMIN DASHBOARD APIs
// ======================================================

// ADMIN LOGOUT
app.post('/api/admin/logout', verifyAdmin, (req, res) => {
    const token = req.headers.authorization.split(' ')[1];
    adminSessions.delete(token);

    res.json({
        message: 'Admin logged out successfully.'
    });
});

// GET ALL USERS
app.get('/api/admin/users', verifyAdmin, (req, res) => {
    const sql = `
        SELECT user_id, name, email, role
        FROM users
        ORDER BY user_id DESC
    `;

    db.query(sql, (err, users) => {
        if (err) return databaseError(res, err);

        res.json({ users });
    });
});

// GET ALL REPORTED ITEMS
app.get('/api/admin/items', verifyAdmin, (req, res) => {
    const sql = `
        SELECT
            items.id AS item_id,
            items.title AS item_name,
            items.category,
            items.description,
            items.location,
            items.status AS item_type,
            items.item_date,
            items.photo_path,
            items.user_id,
            users.name AS reported_by,
            users.email AS reporter_email

        FROM items

        LEFT JOIN users
            ON items.user_id = users.user_id

        ORDER BY items.id DESC
    `;

    db.query(sql, (err, items) => {
        if (err) return databaseError(res, err);

        res.json({ items });
    });
});

// ADMIN RECOVERY REPORTS
app.get('/api/admin/recoveries', verifyAdmin, (req, res) => {
    const sql = `
        SELECT
            r.recovery_id,
            r.lost_item_id,
            r.found_item_id,
            r.owner_confirmed,
            r.finder_confirmed,
            r.recovery_status,
            r.created_at,
            lost.title AS lost_title,
            owner.name AS lost_reported_by,
            found.title AS found_title,
            finder.name AS found_reported_by
        FROM item_recoveries r
        JOIN items lost ON r.lost_item_id = lost.id
        JOIN items found ON r.found_item_id = found.id
        LEFT JOIN users owner ON lost.user_id = owner.user_id
        LEFT JOIN users finder ON found.user_id = finder.user_id
        ORDER BY r.recovery_id DESC
    `;

    db.query(sql, (err, recoveries) => {
        if (err) return databaseError(res, err);
        res.json({ recoveries });
    });
});
// GET DASHBOARD STATISTICS
app.get('/api/admin/stats', verifyAdmin, (req, res) => {
    const sql = `
        SELECT
            (SELECT COUNT(*) FROM users) AS total_users,
            (SELECT COUNT(*) FROM items) AS total_items,
            (SELECT COUNT(*) FROM items WHERE status = 'lost') AS total_lost,
            (SELECT COUNT(*) FROM items WHERE status = 'found') AS total_found
    `;

    db.query(sql, (err, result) => {
        if (err) return databaseError(res, err);

        res.json({
            statistics: result[0]
        });
    });
});
// DELETE A REPORTED ITEM (ADMIN)
app.delete('/api/admin/items/:id', verifyAdmin, (req, res) => {
    const itemId = req.params.id;

    db.beginTransaction((transactionErr) => {
        if (transactionErr) return databaseError(res, transactionErr);

        db.query(
            'SELECT id, photo_path FROM items WHERE id = ? FOR UPDATE',
            [itemId],
            (err, rows) => {
                if (err) {
                    return db.rollback(() => databaseError(res, err));
                }

                if (rows.length === 0) {
                    return db.rollback(() => res.status(404).json({
                        message: 'Item report not found.'
                    }));
                }

                const photoPath = rows[0].photo_path;

                db.query(
                    'DELETE FROM item_recoveries WHERE lost_item_id = ? OR found_item_id = ?',
                    [itemId, itemId],
                    (recoveryErr) => {
                        if (recoveryErr) {
                            return db.rollback(() => databaseError(res, recoveryErr));
                        }

                        db.query(
                            'DELETE FROM items WHERE id = ?',
                            [itemId],
                            (deleteErr, deleteResult) => {
                                if (deleteErr) {
                                    return db.rollback(() => databaseError(res, deleteErr));
                                }

                                if (deleteResult.affectedRows !== 1) {
                                    return db.rollback(() => res.status(404).json({
                                        message: 'Item report could not be deleted.'
                                    }));
                                }

                                db.commit((commitErr) => {
                                    if (commitErr) {
                                        return db.rollback(() => databaseError(res, commitErr));
                                    }

                                    if (photoPath) {
                                        const fullPath = path.join(
                                            uploadFolder,
                                            path.basename(photoPath)
                                        );

                                        fs.unlink(fullPath, (fileErr) => {
                                            if (fileErr && fileErr.code !== 'ENOENT') {
                                                console.error('Photo deletion error:', fileErr.message);
                                            }
                                        });
                                    }

                                    res.json({
                                        message: 'Item report deleted successfully.'
                                    });
                                });
                            }
                        );
                    }
                );
            }
        );
    });
});

// DELETE A USER AND THEIR REPORTS (ADMIN)
app.delete('/api/admin/users/:id', verifyAdmin, (req, res) => {
    const userId = req.params.id;

    if (String(userId) === String(req.adminId)) {
        return res.status(400).json({
            message: 'You cannot delete your own admin account while logged in.'
        });
    }

    db.beginTransaction((transactionErr) => {
        if (transactionErr) return databaseError(res, transactionErr);

        db.query(
            'SELECT user_id, role FROM users WHERE user_id = ? FOR UPDATE',
            [userId],
            (err, userRows) => {
                if (err) return db.rollback(() => databaseError(res, err));

                if (userRows.length === 0) {
                    return db.rollback(() => res.status(404).json({
                        message: 'User not found.'
                    }));
                }

                if (String(userRows[0].role).toUpperCase() === 'ADMIN') {
                    return db.rollback(() => res.status(403).json({
                        message: 'Admin accounts cannot be deleted from this dashboard.'
                    }));
                }

                db.query(
                    'SELECT id, photo_path FROM items WHERE user_id = ?',
                    [userId],
                    (itemsErr, itemRows) => {
                        if (itemsErr) {
                            return db.rollback(() => databaseError(res, itemsErr));
                        }

                        const itemIds = itemRows.map(item => item.id);

                        const deleteItemsAndUser = () => {
                            db.query(
                                'DELETE FROM password_resets WHERE user_id = ?',
                                [userId],
                                (resetErr) => {
                                    if (resetErr) {
                                        return db.rollback(() => databaseError(res, resetErr));
                                    }

                                    db.query(
                                        'DELETE FROM items WHERE user_id = ?',
                                        [userId],
                                        (itemsDeleteErr) => {
                                            if (itemsDeleteErr) {
                                                return db.rollback(() => databaseError(res, itemsDeleteErr));
                                            }

                                            db.query(
                                                'DELETE FROM users WHERE user_id = ?',
                                                [userId],
                                                (userDeleteErr, userDeleteResult) => {
                                                    if (userDeleteErr) {
                                                        return db.rollback(() => databaseError(res, userDeleteErr));
                                                    }

                                                    if (userDeleteResult.affectedRows !== 1) {
                                                        return db.rollback(() => res.status(404).json({
                                                            message: 'User could not be deleted.'
                                                        }));
                                                    }

                                                    db.commit((commitErr) => {
                                                        if (commitErr) {
                                                            return db.rollback(() => databaseError(res, commitErr));
                                                        }

                                                        itemRows.forEach(item => {
                                                            if (item.photo_path) {
                                                                const fullPath = path.join(
                                                                    uploadFolder,
                                                                    path.basename(item.photo_path)
                                                                );

                                                                fs.unlink(fullPath, (fileErr) => {
                                                                    if (fileErr && fileErr.code !== 'ENOENT') {
                                                                        console.error('Photo deletion error:', fileErr.message);
                                                                    }
                                                                });
                                                            }
                                                        });

                                                        res.json({
                                                            message: 'User and their item reports deleted successfully.'
                                                        });
                                                    });
                                                }
                                            );
                                        }
                                    );
                                }
                            );
                        };

                        if (itemIds.length === 0) {
                            return deleteItemsAndUser();
                        }

                        const placeholders = itemIds.map(() => '?').join(',');

                        db.query(
                            `DELETE FROM item_recoveries
                             WHERE lost_item_id IN (${placeholders})
                                OR found_item_id IN (${placeholders})`,
                            [...itemIds, ...itemIds],
                            (recoveryErr) => {
                                if (recoveryErr) {
                                    return db.rollback(() => databaseError(res, recoveryErr));
                                }

                                deleteItemsAndUser();
                            }
                        );
                    }
                );
            }
        );
    });
});

// ======================================================
// FORGOT PASSWORD - SEND OTP
// ======================================================

app.post('/forgot-password', (req, res) => {
    const email = (req.body.email || '').trim().toLowerCase();

    if (!email || !isValidEmail(email)) {
        return res.status(400).json({
            message: 'Please enter a valid email address.'
        });
    }

    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
        return res.status(500).json({
            message: 'Email service is not configured.'
        });
    }

    db.query(
        'SELECT user_id FROM users WHERE email = ? AND UPPER(role) != ?',
        [email, 'ADMIN'],
        (err, result) => {
            if (err) return databaseError(res, err);

            if (result.length === 0) {
                return res.json({
                    message: 'If this email is registered, an OTP will be sent.'
                });
            }

            const userId = result[0].user_id;
            const otp = crypto.randomInt(100000, 1000000).toString();

            bcrypt.hash(otp, 10, (hashErr, otpHash) => {
                if (hashErr) {
                    return res.status(500).json({
                        message: 'Could not generate OTP.'
                    });
                }

                db.query(
                    'DELETE FROM password_resets WHERE user_id = ?',
                    [userId],
                    (deleteErr) => {
                        if (deleteErr) return databaseError(res, deleteErr);

                        db.query(
                            `INSERT INTO password_resets
                             (user_id, otp_hash, expires_at, attempts, used)
                             VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 5 MINUTE), 0, FALSE)`,
                            [userId, otpHash],
                            (insertErr) => {
                                if (insertErr) return databaseError(res, insertErr);

                                transporter.sendMail({
                                    from: process.env.EMAIL_USER,
                                    to: email,
                                    subject: 'Lost and Found - Password Reset OTP',
                                    text: `Your password reset OTP is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`
                                }, (mailErr) => {
                                    if (mailErr) {
                                        console.error('Email sending error:', mailErr.message);

                                        db.query(
                                            'DELETE FROM password_resets WHERE user_id = ?',
                                            [userId]
                                        );

                                        return res.status(500).json({
                                            message: 'Could not send OTP email. Please try again.'
                                        });
                                    }

                                    res.json({
                                        message: 'OTP sent successfully to your registered email.'
                                    });
                                });
                            }
                        );
                    }
                );
            });
        }
    );
});

// ======================================================
// RESET PASSWORD
// ======================================================

app.post('/reset-password', (req, res) => {
    const email = (req.body.email || '').trim().toLowerCase();
    const otp = (req.body.otp || '').trim();
    const newPassword = req.body.newPassword;
    const confirmPassword = req.body.confirmPassword;

    if (!email || !otp || !newPassword || !confirmPassword) {
        return res.status(400).json({
            message: 'Please fill all fields.'
        });
    }

    if (!/^\d{6}$/.test(otp)) {
        return res.status(400).json({
            message: 'Enter a valid six-digit OTP.'
        });
    }

    if (newPassword.length < 6) {
        return res.status(400).json({
            message: 'Password must contain at least 6 characters.'
        });
    }

    if (newPassword !== confirmPassword) {
        return res.status(400).json({
            message: 'Passwords do not match.'
        });
    }

    const sql = `
        SELECT
            pr.id,
            pr.otp_hash,
            pr.attempts,
            u.user_id

        FROM password_resets pr

        JOIN users u
            ON pr.user_id = u.user_id

        WHERE u.email = ?
        AND pr.used = FALSE
        AND pr.expires_at > NOW()
        AND pr.attempts < 5

        ORDER BY pr.created_at DESC
        LIMIT 1
    `;

    db.query(sql, [email], (err, result) => {
        if (err) return databaseError(res, err);

        if (result.length === 0) {
            return res.status(400).json({
                message: 'OTP is invalid, expired, or locked. Please request a new OTP.'
            });
        }

        const reset = result[0];

        bcrypt.compare(otp, reset.otp_hash, (compareErr, match) => {
            if (compareErr) {
                return res.status(500).json({
                    message: 'OTP verification failed.'
                });
            }

            if (!match) {
                db.query(
                    'UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?',
                    [reset.id]
                );

                return res.status(400).json({
                    message: 'Incorrect OTP. Please try again.'
                });
            }

            bcrypt.hash(newPassword, 10, (hashErr, newHash) => {
                if (hashErr) {
                    return res.status(500).json({
                        message: 'Could not update password.'
                    });
                }

                db.beginTransaction((transactionErr) => {
                    if (transactionErr) return databaseError(res, transactionErr);

                    db.query(
                        `UPDATE users
                         SET password = ?
                         WHERE user_id = ?`,
                        [newHash, reset.user_id],
                        (updateErr) => {
                            if (updateErr) {
                                return db.rollback(() => databaseError(res, updateErr));
                            }

                            db.query(
                                `UPDATE password_resets
                                 SET used = TRUE
                                 WHERE id = ? AND used = FALSE`,
                                [reset.id],
                                (usedErr, usedResult) => {
                                    if (usedErr) {
                                        return db.rollback(() => databaseError(res, usedErr));
                                    }

                                    if (usedResult.affectedRows !== 1) {
                                        return db.rollback(() => {
                                            res.status(400).json({
                                                message: 'OTP has already been used. Request a new OTP.'
                                            });
                                        });
                                    }

                                    db.commit((commitErr) => {
                                        if (commitErr) {
                                            return db.rollback(() => databaseError(res, commitErr));
                                        }

                                        res.json({
                                            message: 'Password changed successfully! Please log in.'
                                        });
                                    });
                                }
                            );
                        }
                    );
                });
            });
        });
    });
});

// ======================================================
// MULTER ERROR HANDLING
// ======================================================

app.use((err, req, res, next) => {
    if (req.file) {
        deleteUploadedFile(req.file);
    }

    if (err instanceof multer.MulterError) {
        return res.status(400).json({
            message: err.code === 'LIMIT_FILE_SIZE'
                ? 'Image size must be less than 5 MB.'
                : err.message
        });
    }

    if (err) {
        return res.status(400).json({
            message: err.message || 'Something went wrong.'
        });
    }

    next();
});

// ======================================================
// START SERVER
// ======================================================

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Test URL: http://localhost:${PORT}/test`);
});