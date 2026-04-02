const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

function getPeriodCondition(col, periodo, dataInicio, dataFim) {
    if (periodo === 'personalizado' && dataInicio && dataFim) {
        return `${col} >= '${dataInicio} 00:00:00' AND ${col} <= '${dataFim} 23:59:59'`;
    }
    switch (periodo) {
        case 'semana': return `${col} >= NOW() - INTERVAL '7 days'`;
        case 'trimestre': return `${col} >= NOW() - INTERVAL '3 months'`;
        case 'ano': return `${col} >= NOW() - INTERVAL '1 year'`;
        default: return `${col} >= DATE_TRUNC('month', NOW())`;
    }
}

// ── VENDAS ────────────────────────────────────────────────────────────────────

// GET /api/relatorios/vendas/resumo
router.get('/vendas/resumo', authMiddleware, async (req, res) => {
    try {
        const { periodo = 'mes', dataInicio, dataFim } = req.query;
        const cond = getPeriodCondition('v.created_at', periodo, dataInicio, dataFim);

        const { rows: [totais] } = await pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE status_pedido != 'cancelado') as total_pedidos,
                COALESCE(SUM(valor_total) FILTER (WHERE status_pedido != 'cancelado'), 0) as faturamento,
                COUNT(*) FILTER (WHERE status_pedido = 'cancelado') as cancelados,
                COALESCE(AVG(valor_total) FILTER (WHERE status_pedido != 'cancelado'), 0) as ticket_medio
            FROM vendas v WHERE ${cond.replace('v.created_at', 'created_at')}
        `);

        const { rows: porStatus } = await pool.query(`
            SELECT status_pedido as status, COUNT(*) as count, COALESCE(SUM(valor_total), 0) as total
            FROM vendas v WHERE ${cond.replace('v.created_at', 'created_at')}
            GROUP BY status_pedido ORDER BY count DESC
        `);

        const { rows: porFormaPagamento } = await pool.query(`
            SELECT forma_pagamento as metodo, COUNT(*) as count, COALESCE(SUM(valor_total), 0) as total
            FROM vendas v WHERE ${cond.replace('v.created_at', 'created_at')} AND status_pedido != 'cancelado'
            GROUP BY forma_pagamento ORDER BY total DESC
        `);

        const { rows: diario } = await pool.query(`
            SELECT created_at::date as dia, COUNT(*) as pedidos, COALESCE(SUM(valor_total), 0) as total
            FROM vendas v WHERE ${cond.replace('v.created_at', 'created_at')} AND status_pedido != 'cancelado'
            GROUP BY created_at::date ORDER BY dia ASC
        `);

        res.json({
            totais: {
                pedidos: parseInt(totais.total_pedidos),
                faturamento: parseFloat(totais.faturamento),
                cancelados: parseInt(totais.cancelados),
                ticketMedio: parseFloat(totais.ticket_medio),
            },
            porStatus,
            porFormaPagamento,
            diario,
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/relatorios/vendas/produtos
router.get('/vendas/produtos', authMiddleware, async (req, res) => {
    try {
        const { periodo = 'mes', dataInicio, dataFim } = req.query;
        const cond = getPeriodCondition('v.created_at', periodo, dataInicio, dataFim);

        const { rows: topProdutos } = await pool.query(`
            SELECT p.nome, p.sku,
                SUM(vi.quantidade) as unidades,
                COALESCE(SUM(vi.subtotal), 0) as faturamento
            FROM venda_itens vi
            JOIN produtos p ON vi.produto_id = p.id
            JOIN vendas v ON vi.venda_id = v.id
            WHERE ${cond} AND v.status_pedido != 'cancelado'
            GROUP BY p.id, p.nome, p.sku ORDER BY faturamento DESC LIMIT 20
        `);

        const { rows: porCategoria } = await pool.query(`
            SELECT c.nome as categoria, SUM(vi.quantidade) as unidades, COALESCE(SUM(vi.subtotal), 0) as faturamento
            FROM venda_itens vi
            JOIN produtos p ON vi.produto_id = p.id
            JOIN categorias c ON p.categoria_id = c.id
            JOIN vendas v ON vi.venda_id = v.id
            WHERE ${cond} AND v.status_pedido != 'cancelado'
            GROUP BY c.id, c.nome ORDER BY faturamento DESC
        `);

        res.json({ topProdutos, porCategoria });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── CLIENTES ─────────────────────────────────────────────────────────────────

// GET /api/relatorios/clientes/resumo
router.get('/clientes/resumo', authMiddleware, async (req, res) => {
    try {
        const { periodo = 'mes', dataInicio, dataFim } = req.query;
        const condVendas = getPeriodCondition('v.created_at', periodo, dataInicio, dataFim);

        const { rows: [totais] } = await pool.query(`SELECT COUNT(*) as total FROM clientes`);
        const { rows: [novos] } = await pool.query(`
            SELECT COUNT(*) as total FROM clientes WHERE ${getPeriodCondition('created_at', periodo, dataInicio, dataFim)}
        `);

        const { rows: topClientes } = await pool.query(`
            SELECT c.nome, c.email, c.telefone,
                COUNT(v.id) as pedidos,
                COALESCE(SUM(v.valor_total), 0) as gasto_total
            FROM clientes c
            LEFT JOIN vendas v ON v.cliente_id = c.id AND ${condVendas} AND v.status_pedido != 'cancelado'
            GROUP BY c.id, c.nome, c.email, c.telefone
            HAVING COUNT(v.id) > 0
            ORDER BY gasto_total DESC LIMIT 20
        `);

        const { rows: semCompra } = await pool.query(`
            SELECT c.nome, c.email, c.created_at
            FROM clientes c
            LEFT JOIN vendas v ON v.cliente_id = c.id AND v.status_pedido != 'cancelado'
            WHERE v.id IS NULL
            ORDER BY c.created_at DESC LIMIT 10
        `);

        res.json({
            totais: {
                total: parseInt(totais.total),
                novos: parseInt(novos.total),
            },
            topClientes,
            semCompra,
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── DESPESAS ──────────────────────────────────────────────────────────────────

// GET /api/relatorios/despesas/resumo
router.get('/despesas/resumo', authMiddleware, async (req, res) => {
    try {
        const { periodo = 'mes', dataInicio, dataFim } = req.query;
        const cond = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);

        const { rows: [totais] } = await pool.query(`
            SELECT COUNT(*) as count, COALESCE(SUM(valor), 0) as total
            FROM despesas WHERE ${cond}
        `);

        const { rows: porCategoria } = await pool.query(`
            SELECT categoria, COUNT(*) as count, COALESCE(SUM(valor), 0) as total
            FROM despesas WHERE ${cond}
            GROUP BY categoria ORDER BY total DESC
        `);

        const { rows: diario } = await pool.query(`
            SELECT data::date as dia, COALESCE(SUM(valor), 0) as total
            FROM despesas WHERE ${cond}
            GROUP BY data::date ORDER BY dia ASC
        `);

        const { rows: lista } = await pool.query(`
            SELECT id, descricao, valor, categoria, data, status
            FROM despesas WHERE ${cond}
            ORDER BY data DESC LIMIT 50
        `);

        res.json({
            totais: { count: parseInt(totais.count), total: parseFloat(totais.total) },
            porCategoria,
            diario,
            lista,
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── ESTOQUE ───────────────────────────────────────────────────────────────────

// GET /api/relatorios/estoque/resumo
router.get('/estoque/resumo', authMiddleware, async (req, res) => {
    try {
        const { rows: [totais] } = await pool.query(`
            SELECT
                COUNT(DISTINCT p.id) as total_produtos,
                COALESCE(SUM(var.estoque), 0) as total_unidades,
                COUNT(DISTINCT p.id) FILTER (WHERE (SELECT COALESCE(SUM(v2.estoque),0) FROM variacoes v2 WHERE v2.produto_id = p.id) = 0) as esgotados,
                COUNT(DISTINCT p.id) FILTER (WHERE (SELECT COALESCE(SUM(v2.estoque),0) FROM variacoes v2 WHERE v2.produto_id = p.id) <= 5 AND (SELECT COALESCE(SUM(v2.estoque),0) FROM variacoes v2 WHERE v2.produto_id = p.id) > 0) as criticos
            FROM produtos p
            JOIN variacoes var ON var.produto_id = p.id
            WHERE p.ativo = true
        `);

        const { rows: criticos } = await pool.query(`
            SELECT p.nome, p.sku, SUM(v.estoque) as estoque_total
            FROM produtos p JOIN variacoes v ON v.produto_id = p.id
            WHERE p.ativo = true
            GROUP BY p.id, p.nome, p.sku
            HAVING SUM(v.estoque) <= 5
            ORDER BY estoque_total ASC LIMIT 20
        `);

        const { rows: porCategoria } = await pool.query(`
            SELECT c.nome as categoria, SUM(v.estoque) as estoque_total, COUNT(DISTINCT p.id) as produtos
            FROM produtos p
            JOIN variacoes v ON v.produto_id = p.id
            JOIN categorias c ON p.categoria_id = c.id
            WHERE p.ativo = true
            GROUP BY c.id, c.nome ORDER BY estoque_total DESC
        `);

        res.json({
            totais: {
                totalProdutos: parseInt(totais.total_produtos),
                totalUnidades: parseInt(totais.total_unidades),
                esgotados: parseInt(totais.esgotados),
                criticos: parseInt(totais.criticos),
            },
            criticos,
            porCategoria,
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
