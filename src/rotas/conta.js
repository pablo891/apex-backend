const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// Helper: builds date filter SQL based on period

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

function getPrevPeriodCondition(col, periodo, dataInicio, dataFim) {
    if (periodo === 'personalizado' && dataInicio && dataFim) {
        // For custom, maybe previous period is the same amount of days before
        const diffDays = Math.ceil((new Date(dataFim) - new Date(dataInicio)) / (1000 * 60 * 60 * 24));
        return `${col} >= '${dataInicio} 00:00:00'::timestamp - INTERVAL '${diffDays} days' AND ${col} <= '${dataInicio} 00:00:00'`;
    }
    switch (periodo) {
        case 'semana': return `${col} >= NOW() - INTERVAL '14 days' AND ${col} < NOW() - INTERVAL '7 days'`;
        case 'trimestre': return `${col} >= NOW() - INTERVAL '6 months' AND ${col} < NOW() - INTERVAL '3 months'`;
        case 'ano': return `${col} >= NOW() - INTERVAL '2 years' AND ${col} < NOW() - INTERVAL '1 year'`;
        default: return `${col} >= DATE_TRUNC('month', NOW()) - INTERVAL '1 month' AND ${col} < DATE_TRUNC('month', NOW())`;
    }
}

// GET /api/conta/resumo — Financial overview
router.get('/resumo', authMiddleware, async (req, res) => {
    try {
        const { periodo = 'mes' } = req.query;
        const { dataInicio, dataFim } = req.query;
        const condVendas = getPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const condTrans = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);
        const prevCondVendas = getPrevPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const prevCondTrans = getPrevPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);

        // 1. Receitas (Vendas + Importadas)
        const { rows: [receita] } = await pool.query(
            `SELECT COALESCE(SUM(valor_total), 0) as total, COUNT(*) as count FROM vendas WHERE ${condVendas} AND status_pedido != 'cancelado'`
        );
        const { rows: [impReceita] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM transacoes_importadas WHERE ${condTrans} AND tipo = 'receita'`
        );

        // 2. Despesas (Despesas + Importadas)
        const { rows: [despesasTotal] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM despesas WHERE ${condTrans}`
        );
        const { rows: [impDespesas] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM transacoes_importadas WHERE ${condTrans} AND tipo = 'despesa'`
        );

        // 3. Saldo Manual
        const { rows: saldoRows } = await pool.query(
            'SELECT * FROM saldos_manuais ORDER BY data DESC, created_at DESC LIMIT 1'
        );

        // 4. Receita por método
        const { rows: receitaPorMetodo } = await pool.query(
            `SELECT forma_pagamento, SUM(total) as total, SUM(count) as count FROM (
                SELECT forma_pagamento, COALESCE(SUM(valor_total), 0) as total, COUNT(*) as count FROM vendas WHERE ${condVendas} AND status_pedido != 'cancelado' GROUP BY forma_pagamento
                UNION ALL
                SELECT metodo as forma_pagamento, COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM transacoes_importadas WHERE ${condTrans} AND tipo = 'receita' GROUP BY metodo
            ) as t GROUP BY forma_pagamento ORDER BY total DESC`
        );

        // 5. Despesas por categoria
        const { rows: despesasPorCategoria } = await pool.query(
            `SELECT categoria, SUM(total) as total, SUM(count) as count FROM (
                SELECT categoria, COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM despesas WHERE ${condTrans} GROUP BY categoria
                UNION ALL
                SELECT 'importada' as categoria, COALESCE(SUM(valor), 0) as total, COUNT(*) as count FROM transacoes_importadas WHERE ${condTrans} AND tipo = 'despesa'
            ) as t GROUP BY categoria ORDER BY total DESC`
        );

        // 6. Fluxo Diário
        const startStr = (periodo === 'personalizado' && dataInicio) ? dataInicio : (periodo === 'semana' ? new Date(Date.now() - 7*86400000).toISOString() : (periodo === 'ano' ? new Date(Date.now() - 365*86400000).toISOString() : new Date(Date.now() - 29*86400000).toISOString()));
        const endStr = (periodo === 'personalizado' && dataFim) ? dataFim : new Date().toISOString();
        const { rows: fluxoDiario } = await pool.query(`
            SELECT d.dia,
                   COALESCE(v.total, 0) + COALESCE(iv.total, 0) as receita,
                   COALESCE(desp.total, 0) + COALESCE(idp.total, 0) as despesa,
                   (COALESCE(v.total, 0) + COALESCE(iv.total, 0)) - (COALESCE(desp.total, 0) + COALESCE(idp.total, 0)) as saldo
            FROM 
            generate_series(
                COALESCE($1::date, CURRENT_DATE - INTERVAL '29 days'),
                COALESCE($2::date, CURRENT_DATE),
                '1 day'
            )
 AS d(dia)
            LEFT JOIN (
                SELECT created_at::date as dia, SUM(valor_total) as total FROM vendas WHERE status_pedido != 'cancelado' AND ${condVendas} GROUP BY created_at::date
            ) v ON v.dia = d.dia::date
            LEFT JOIN (
                SELECT data::date as dia, SUM(valor) as total FROM transacoes_importadas WHERE tipo = 'receita' GROUP BY data::date
            ) iv ON iv.dia = d.dia::date
            LEFT JOIN (
                SELECT data::date as dia, SUM(valor) as total FROM despesas GROUP BY data::date
            ) desp ON desp.dia = d.dia::date
            LEFT JOIN (
                SELECT data::date as dia, SUM(valor) as total FROM transacoes_importadas WHERE tipo = 'despesa' GROUP BY data::date
            ) idp ON idp.dia = d.dia::date
            ORDER BY d.dia ASC`, [startStr, endStr]);

        // 7. Variações (Período anterior)
        const { rows: [receitaAnterior] } = await pool.query(
            `SELECT COALESCE(SUM(valor_total), 0) as total FROM vendas WHERE ${prevCondVendas} AND status_pedido != 'cancelado'`
        );
        const { rows: [impReceitaAnterior] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total FROM transacoes_importadas WHERE ${prevCondTrans} AND tipo = 'receita'`
        );
        
        const { rows: [despesaAnterior] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total FROM despesas WHERE ${prevCondTrans}`
        );
        const { rows: [impDespesaAnterior] } = await pool.query(
            `SELECT COALESCE(SUM(valor), 0) as total FROM transacoes_importadas WHERE ${prevCondTrans} AND tipo = 'despesa'`
        );

        // Totals
        const receitaAtual = parseFloat(receita.total) + parseFloat(impReceita.total);
        const despesaAtual = parseFloat(despesasTotal.total) + parseFloat(impDespesas.total);
        
        const receitaPrev = parseFloat(receitaAnterior.total) + parseFloat(impReceitaAnterior.total);
        const despesaPrev = parseFloat(despesaAnterior.total) + parseFloat(impDespesaAnterior.total);

        const variacaoReceita = receitaPrev > 0 ? (((receitaAtual - receitaPrev) / receitaPrev) * 100).toFixed(1) : 0;
        const variacaoDespesa = despesaPrev > 0 ? (((despesaAtual - despesaPrev) / despesaPrev) * 100).toFixed(1) : 0;

        res.json({
            receita: { total: receitaAtual, count: parseInt(receita.count) + parseInt(impReceita.count), variacao: parseFloat(variacaoReceita) },
            despesas: { total: despesaAtual, count: parseInt(despesasTotal.count) + parseInt(impDespesas.count), variacao: parseFloat(variacaoDespesa) },
            saldo: receitaAtual - despesaAtual,
            saldoManual: saldoRows[0] || null,
            receitaPorMetodo,
            despesasPorCategoria,
            fluxoDiario: fluxoDiario.map(d => ({
                dia: d.dia,
                receita: parseFloat(d.receita),
                despesa: parseFloat(d.despesa),
                saldo: parseFloat(d.saldo),
            })),
        });
    } catch (err) {
        console.error('[CONTA RESUMO ERROR]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/conta/transacoes — All transactions (sales + expenses + imported)
router.get('/transacoes', authMiddleware, async (req, res) => {
    try {
        const { tipo, periodo = 'mes', dataInicio, dataFim, page = 1, limit = 50 } = req.query;
        const condVendas = getPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const condDespesas = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);
        const condTrans = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);
        const offset = (parseInt(page) - 1) * parseInt(limit);

        const queries = [];

        if (!tipo || tipo === 'todas' || tipo === 'receita') {
            queries.push(
                `SELECT id, 'receita' as tipo, 'Venda #' || numero_pedido as descricao, valor_total as valor, forma_pagamento as metodo, created_at as data, status_pedido as status FROM vendas WHERE status_pedido != 'cancelado' AND ${condVendas}`
            );
            queries.push(
                `SELECT id, 'receita' as tipo, descricao, valor, metodo, data, 'importada' as status FROM transacoes_importadas WHERE tipo = 'receita' AND ${condTrans}`
            );
        }

        if (!tipo || tipo === 'todas' || tipo === 'despesa') {
            queries.push(
                `SELECT id, 'despesa' as tipo, descricao, valor, categoria as metodo, data::timestamp as data, status FROM despesas WHERE ${condDespesas}`
            );
            queries.push(
                `SELECT id, 'despesa' as tipo, descricao, valor, metodo, data, 'importada' as status FROM transacoes_importadas WHERE tipo = 'despesa' AND ${condTrans}`
            );
        }

        if (queries.length === 0) {
            return res.json({ data: [], total: 0 });
        }

        const unionSQL = queries.join(' UNION ALL ');
        const sql = `SELECT * FROM (${unionSQL}) AS todas ORDER BY data DESC LIMIT $1 OFFSET $2`;
        const { rows } = await pool.query(sql, [parseInt(limit), offset]);

        const countSql = `SELECT COUNT(*) as total FROM (${unionSQL}) AS todas`;
        const { rows: [countRow] } = await pool.query(countSql);

        res.json({ data: rows, total: parseInt(countRow.total) });
    } catch (err) {
        console.error('[CONTA TRANSACOES ERROR]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/conta/saldo — Register a manual balance
router.post('/saldo', authMiddleware, async (req, res) => {
    try {
        const { valor, data, observacao } = req.body;
        if (valor === undefined || !data) return res.status(400).json({ error: 'Valor e data são obrigatórios' });

        const { rows: [created] } = await pool.query(
            'INSERT INTO saldos_manuais (valor, data, observacao) VALUES ($1, $2, $3) RETURNING *',
            [valor, data, observacao || null]
        );
        res.status(201).json(created);
    } catch (err) {
        console.error('[CONTA SALDO ERROR]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/conta/saldos — Balance history
router.get('/saldos', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM saldos_manuais ORDER BY data DESC, created_at DESC LIMIT 30');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/conta/saldos/:id
router.delete('/saldos/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query('DELETE FROM saldos_manuais WHERE id = $1', [req.params.id]);
        res.json({ message: 'Registro de saldo removido' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/conta/importar — Import OFX/CSV transactions
router.post('/importar', authMiddleware, async (req, res) => {
    try {
        const { transacoes } = req.body;
        if (!transacoes || !Array.isArray(transacoes) || transacoes.length === 0) {
            return res.status(400).json({ error: 'Nenhuma transação fornecida' });
        }

        let imported = 0;
        let duplicated = 0;

        for (const t of transacoes) {
            const absValor = Math.abs(parseFloat(t.valor));
            const { rows: existing } = await pool.query(
                'SELECT id FROM transacoes_importadas WHERE data::date = $1::date AND valor = $2 AND descricao = $3',
                [t.data, absValor, t.descricao]
            );

            if (existing.length > 0) {
                duplicated++;
                continue;
            }

            await pool.query(
                'INSERT INTO transacoes_importadas (tipo, descricao, valor, data, metodo, origem) VALUES ($1, $2, $3, $4, $5, $6)',
                [
                    parseFloat(t.valor) >= 0 ? 'receita' : 'despesa',
                    t.descricao || 'Transação importada',
                    Math.abs(parseFloat(t.valor)),
                    t.data,
                    t.metodo || 'importação',
                    t.origem || 'csv'
                ]
            );
            imported++;
        }

        res.json({ imported, duplicated, total: transacoes.length });
    } catch (err) {
        console.error('[CONTA IMPORTAR ERROR]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/conta/importadas — List imported transactions
router.get('/importadas', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM transacoes_importadas ORDER BY data DESC LIMIT 200');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/conta/importadas/:id
router.delete('/importadas', authMiddleware, async (req, res) => {
    try {
        await pool.query('DELETE FROM transacoes_importadas WHERE id = $1', [req.params.id]);
        res.json({ message: 'Transação removida' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
