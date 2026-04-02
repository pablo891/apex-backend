const fs = require('fs');
let file = fs.readFileSync('src/rotas/conta.js', 'utf8');

// Replace getDateFilterSQL and getPrevPeriodSQL with column-aware versions
file = file.replace(/function getDateFilterSQL[\s\S]*?function getPrevPeriodSQL/m, `
function getPeriodCondition(col, periodo, dataInicio, dataFim) {
    if (periodo === 'personalizado' && dataInicio && dataFim) {
        return \`\${col} >= '\${dataInicio} 00:00:00' AND \${col} <= '\${dataFim} 23:59:59'\`;
    }
    switch (periodo) {
        case 'semana': return \`\${col} >= NOW() - INTERVAL '7 days'\`;
        case 'trimestre': return \`\${col} >= NOW() - INTERVAL '3 months'\`;
        case 'ano': return \`\${col} >= NOW() - INTERVAL '1 year'\`;
        default: return \`\${col} >= DATE_TRUNC('month', NOW())\`;
    }
}

function getPrevPeriodCondition(col, periodo, dataInicio, dataFim) {
    if (periodo === 'personalizado' && dataInicio && dataFim) {
        // For custom, maybe previous period is the same amount of days before
        const diffDays = Math.ceil((new Date(dataFim) - new Date(dataInicio)) / (1000 * 60 * 60 * 24));
        return \`\${col} >= '\${dataInicio} 00:00:00'::timestamp - INTERVAL '\${diffDays} days' AND \${col} <= '\${dataInicio} 00:00:00'\`;
    }
    switch (periodo) {
        case 'semana': return \`\${col} >= NOW() - INTERVAL '14 days' AND \${col} < NOW() - INTERVAL '7 days'\`;
        case 'trimestre': return \`\${col} >= NOW() - INTERVAL '6 months' AND \${col} < NOW() - INTERVAL '3 months'\`;
        case 'ano': return \`\${col} >= NOW() - INTERVAL '2 years' AND \${col} < NOW() - INTERVAL '1 year'\`;
        default: return \`\${col} >= DATE_TRUNC('month', NOW()) - INTERVAL '1 month' AND \${col} < DATE_TRUNC('month', NOW())\`;
    }
}

function getPrevPeriodSQL`);

file = file.replace(/function getPrevPeriodSQL[\s\S]*?\/\/ GET \/api\/conta\/resumo/m, `// GET /api/conta/resumo`);

// Replace /resumo
file = file.replace(/const df = getDateFilterSQL\(periodo\);\s*const prev = getPrevPeriodSQL\(periodo\);/, `const { dataInicio, dataFim } = req.query;
        const condVendas = getPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const condTrans = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);
        const prevCondVendas = getPrevPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const prevCondTrans = getPrevPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);`);

file = file.replace(/created_at >= \$\{df\}/g, `\${condVendas}`);
file = file.replace(/data::timestamp >= \$\{df\}/g, `\${condTrans}`);

file = file.replace(/created_at >= \$\{prev.start\} AND created_at < \$\{prev.end\}/g, `\${prevCondVendas}`);
file = file.replace(/data::timestamp >= \$\{prev.start\} AND data::timestamp < \$\{prev.end\}/g, `\${prevCondTrans}`);

// Update fluxoDiario
file = file.replace(/generate_series\(CURRENT_DATE - INTERVAL '29 days', CURRENT_DATE, '1 day'\)/g, `
            generate_series(
                COALESCE($1::date, CURRENT_DATE - INTERVAL '29 days'),
                COALESCE($2::date, CURRENT_DATE),
                '1 day'
            )
`);

file = file.replace(/const \{ rows: fluxoDiario \} = await pool\.query\(\`/g, `const startStr = (periodo === 'personalizado' && dataInicio) ? dataInicio : (periodo === 'semana' ? new Date(Date.now() - 7*86400000).toISOString() : (periodo === 'ano' ? new Date(Date.now() - 365*86400000).toISOString() : new Date(Date.now() - 29*86400000).toISOString()));
        const endStr = (periodo === 'personalizado' && dataFim) ? dataFim : new Date().toISOString();
        const { rows: fluxoDiario } = await pool.query(\``);

file = file.replace(/ORDER BY d\.dia ASC\s*\`\);/g, `ORDER BY d.dia ASC\`, [startStr, endStr]);`);

// Update /transacoes
file = file.replace(/const \{ tipo, page = 1, limit = 50 \} = req.query;/, `const { tipo, periodo = 'mes', dataInicio, dataFim, page = 1, limit = 50 } = req.query;
        const condVendas = getPeriodCondition('created_at', periodo, dataInicio, dataFim);
        const condDespesas = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);
        const condTrans = getPeriodCondition('data::timestamp', periodo, dataInicio, dataFim);`);

file = file.replace(/WHERE status_pedido != 'cancelado'/g, `WHERE status_pedido != 'cancelado' AND \${condVendas}`);
file = file.replace(/FROM despesas"/g, `FROM despesas WHERE \${condDespesas}"`);
file = file.replace(/FROM transacoes_importadas"/g, `FROM transacoes_importadas WHERE \${condTrans}"`);

fs.writeFileSync('src/rotas/conta.js', file);
