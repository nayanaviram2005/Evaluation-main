const express = require('express');
const rateLimit = require('express-rate-limit');
const { isLoggedIn } = require('../middleware/auth');
const { attachmentUpload, avatarUpload } = require('../middleware/upload');
const auth = require('../controllers/auth.controller');
const users = require('../controllers/user.controller');
const chats = require('../controllers/chat.controller');
const messages = require('../controllers/message.controller');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.get('/auth/me', isLoggedIn, auth.me);

router.get('/users', isLoggedIn, users.searchUsers);
router.patch('/users/me', isLoggedIn, avatarUpload, users.updateMe);

router.get('/chats', isLoggedIn, chats.listChats);
router.post('/chats', isLoggedIn, chats.accessChat);
router.get('/chats/:chatId', isLoggedIn, chats.getChat);

router.get('/messages/starred', isLoggedIn, messages.listStarred);
router.get('/messages/search/:chatId', isLoggedIn, messages.searchMessages);
router.get('/messages/:chatId', isLoggedIn, messages.listMessages);
router.put('/messages/read/:chatId', isLoggedIn, messages.markChatRead);
router.post('/messages/attachments', isLoggedIn, attachmentUpload, messages.sendAttachments);
router.patch('/messages/:chatId/:messageId', isLoggedIn, messages.edit);
router.delete('/messages/:chatId/:messageId', isLoggedIn, messages.remove);
router.put('/messages/:chatId/:messageId/reaction', isLoggedIn, messages.react);
router.put('/messages/:chatId/:messageId/star', isLoggedIn, messages.star);
router.post('/messages/:chatId/:messageId/forward', isLoggedIn, messages.forward);

module.exports = router;
