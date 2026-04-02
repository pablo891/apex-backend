const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/dashboard
router.get('/', authMiddleware, async (req, res) => {
    try {
        // Today's sales
        const today = new Date().toISOString().split('T')[0];
        const { rows: [vendasHoje] } = await pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(valor_total), 0) as total
      FROM vendas WHERE created_at::date = $1 AND status_pedido != 'cancelado'`, [today]);

        // Monthly revenue
        const { rows: [faturamentoMensal] } = await pool.query(`SELECT COALESCE(SUM(valor_total), 0) as total
      FROM vendas WHERE TO_CHAR(created_at, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM') AND status_pedido != 'cancelado'`);

        // Monthly expenses
        const { rows: [despesasMensal] } = await pool.query(`SELECT COALESCE(SUM(valor), 0) as total
      FROM despesas WHERE TO_CHAR(data::timestamp, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM')`);

        // Net profit
        const lucroLiquido = parseFloat(faturamentoMensal.total) - parseFloat(despesasMensal.total);

        // Average ticket
        const { rows: [totalVendasMes] } = await pool.query(`SELECT COUNT(*) as count FROM vendas
      WHERE TO_CHAR(created_at, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM') AND status_pedido != 'cancelado'`);
        const ticketMedio = parseInt(totalVendasMes.count) > 0 ? parseFloat(faturamentoMensal.total) / parseInt(totalVendasMes.count) : 0;

        // Top 5 products
        const { rows: topProdutos } = await pool.query(`SELECT p.nome, p.foto_principal, SUM(vi.quantidade) as total_vendido, SUM(vi.subtotal) as total_valor
      FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id JOIN vendas v ON vi.venda_id = v.id
      WHERE TO_CHAR(v.created_at, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM') AND v.status_pedido != 'cancelado'
      GROUP BY p.id, p.nome, p.foto_principal ORDER BY total_vendido DESC LIMIT 5`);

        // Sales by category
        const { rows: vendasPorCategoria } = await pool.query(`SELECT c.nome as categoria, SUM(vi.subtotal) as total
      FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id JOIN categorias c ON p.categoria_id = c.id JOIN vendas v ON vi.venda_id = v.id
      WHERE TO_CHAR(v.created_at, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM') AND v.status_pedido != 'cancelado'
      GROUP BY c.id, c.nome ORDER BY total DESC`);

        // Pending orders
        const { rows: [pedidosPendentes] } = await pool.query(`SELECT COUNT(*) as count FROM vendas WHERE status_pedido IN ('novo', 'confirmado', 'separacao')`);

        // Daily sales (last 30 days)
        const { rows: vendasDiarias } = await pool.query(`SELECT created_at::date as dia, COUNT(*) as count, SUM(valor_total) as total
      FROM vendas WHERE created_at >= NOW() - INTERVAL '30 days' AND status_pedido != 'cancelado'
      GROUP BY created_at::date ORDER BY dia ASC`);

        // Low stock products
        const { rows: estoqueBaixo } = await pool.query(`SELECT p.nome, p.sku, p.foto_principal, v.tamanho, v.cor, v.estoque
      FROM variacoes v JOIN produtos p ON v.produto_id = p.id
      WHERE v.estoque <= 5 AND v.estoque > 0 AND p.ativo = true
      ORDER BY v.estoque ASC LIMIT 10`);

        // Out of stock
        const { rows: esgotados } = await pool.query(`SELECT p.nome, p.sku FROM produtos p
      WHERE p.ativo = true AND (SELECT COALESCE(SUM(v.estoque), 0) FROM variacoes v WHERE v.produto_id = p.id) = 0`);

        // Previous month comparison
        const { rows: [faturamentoMesAnterior] } = await pool.query(`SELECT COALESCE(SUM(valor_total), 0) as total
      FROM vendas WHERE TO_CHAR(created_at, 'YYYY-MM') = TO_CHAR(NOW() - INTERVAL '1 month', 'YYYY-MM') AND status_pedido != 'cancelado'`);
        const variacao = parseFloat(faturamentoMesAnterior.total) > 0
            ? (((parseFloat(faturamentoMensal.total) - parseFloat(faturamentoMesAnterior.total)) / parseFloat(faturamentoMesAnterior.total)) * 100).toFixed(1)
            : 0;

        // Total clients
        const { rows: [totalClientes] } = await pool.query('SELECT COUNT(*) as count FROM clientes');

        // Total products
        const { rows: [totalProdutos] } = await pool.query('SELECT COUNT(*) as count FROM produtos WHERE ativo = true');

        // Expenses by category (current month)
        const { rows: despesasPorCategoria } = await pool.query(`SELECT categoria, SUM(valor) as total
      FROM despesas WHERE TO_CHAR(data::timestamp, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM')
      GROUP BY categoria ORDER BY total DESC`);

        res.json({
            vendasHoje: { count: parseInt(vendasHoje.count), total: parseFloat(vendasHoje.total) },
            faturamentoMensal: parseFloat(faturamentoMensal.total),
            despesasMensal: parseFloat(despesasMensal.total),
            lucroLiquido,
            ticketMedio: ticketMedio.toFixed(2),
            topProdutos,
            vendasPorCategoria,
            pedidosPendentes: parseInt(pedidosPendentes.count),
            vendasDiarias,
            estoqueBaixo,
            esgotados,
            variacaoMesAnterior: parseFloat(variacao),
            faturamentoMesAnterior: parseFloat(faturamentoMesAnterior.total),
            totalClientes: parseInt(totalClientes.count),
            totalProdutos: parseInt(totalProdutos.count),
            despesasPorCategoria,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
