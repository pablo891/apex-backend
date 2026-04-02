const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');
require('dotenv').config();

// POST /api/auth/login
router.post('/login', async (req, res) => {
    try {
        const { email, senha } = req.body;
        if (!email || !senha) return res.status(400).json({ error: 'Email e senha são obrigatórios' });

        const { rows } = await pool.query('SELECT * FROM usuarios WHERE email = $1', [email]);
        const user = rows[0];
        if (!user) return res.status(401).json({ error: 'Credenciais inválidas' });

        const valid = await bcrypt.compare(senha, user.senha);
        if (!valid) return res.status(401).json({ error: 'Credenciais inválidas' });

        const token = jwt.sign({ id: user.id, email: user.email, nome: user.nome, role: user.role }, process.env.JWT_SECRET, { expiresIn: '24h' });

        res.json({ token, user: { id: user.id, nome: user.nome, email: user.email, role: user.role, avatar: user.avatar } });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/auth/me
router.get('/me', authMiddleware, async (req, res) => {
    const { rows } = await pool.query('SELECT id, nome, email, role, avatar FROM usuarios WHERE id = $1', [req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
    res.json(rows[0]);
});

module.exports = router;
