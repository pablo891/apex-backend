const { pool, initializeDatabase } = require('./banco-dados');
const bcrypt = require('bcryptjs');

async function seed() {
    await initializeDatabase();

    // Check if already seeded
    const { rows } = await pool.query('SELECT id FROM usuarios LIMIT 1');
    if (rows.length > 0) {
        console.log('Database already seeded. Skipping.');
        process.exit(0);
    }

    console.log('Seeding database...');

    // Create default admin
    const hashedPassword = await bcrypt.hash('apeximports@3245', 10);
    await pool.query(
        `INSERT INTO usuarios (nome, email, senha, role) VALUES ($1, $2, $3, $4)`,
        ['Apex Imports', 'apeximports@gmail.com', hashedPassword, 'admin']
    );

    // Create categories
    const categorias = [
        { nome: 'Camisas', descricao: 'Camisas esportivas e casuais', icone: '👕' },
        { nome: 'Shorts', descricao: 'Shorts esportivos', icone: '🩳' },
        { nome: 'Calças', descricao: 'Calças esportivas e joggers', icone: '👖' },
        { nome: 'Tênis', descricao: 'Tênis esportivos e casuais', icone: '👟' },
        { nome: 'Bonés', descricao: 'Bonés e chapéus', icone: '🧢' },
        { nome: 'Acessórios', descricao: 'Meias, mochilas e outros acessórios', icone: '🎒' },
    ];

    const categoriaIds = {};
    for (const cat of categorias) {
        const { rows: [row] } = await pool.query(
            `INSERT INTO categorias (nome, descricao, icone) VALUES ($1, $2, $3) RETURNING id`,
            [cat.nome, cat.descricao, cat.icone]
        );
        categoriaIds[cat.nome] = row.id;
    }

    // Create brands
    const marcas = ['Nike', 'Adidas', 'Puma', 'New Balance', 'Under Armour', 'Jordan'];
    const marcaIds = {};
    for (const m of marcas) {
        const { rows: [row] } = await pool.query(
            `INSERT INTO marcas (nome) VALUES ($1) RETURNING id`,
            [m]
        );
        marcaIds[m] = row.id;
    }

    // Create sample products
    const produtos = [
        {
            nome: 'Camisa Nike Dri-FIT Academy',
            descricao: 'Camisa esportiva Nike com tecnologia Dri-FIT para máximo conforto durante o treino.',
            categoria: 'Camisas', marca: 'Nike', sku: 'NK-CAM-001',
            preco_custo: 89.90, preco_venda: 179.90,
        },
        {
            nome: 'Short Adidas Essentials',
            descricao: 'Short confortável Adidas para treinos e uso casual.',
            categoria: 'Shorts', marca: 'Adidas', sku: 'AD-SHR-001',
            preco_custo: 59.90, preco_venda: 129.90,
        },
        {
            nome: 'Tênis Nike Air Max 90',
            descricao: 'O icônico Air Max 90 com amortecimento Air visível.',
            categoria: 'Tênis', marca: 'Nike', sku: 'NK-TEN-001',
            preco_custo: 299.90, preco_venda: 599.90,
        },
        {
            nome: 'Calça Puma Essentials Jogger',
            descricao: 'Calça jogger confortável para treino e dia a dia.',
            categoria: 'Calças', marca: 'Puma', sku: 'PM-CAL-001',
            preco_custo: 79.90, preco_venda: 169.90,
        },
        {
            nome: 'Boné Jordan Jumpman',
            descricao: 'Boné clássico Jordan com logo Jumpman bordado.',
            categoria: 'Bonés', marca: 'Jordan', sku: 'JD-BON-001',
            preco_custo: 49.90, preco_venda: 119.90,
        },
        {
            nome: 'Camisa Adidas Trefoil Essentials',
            descricao: 'Camisa casual Adidas com logo Trefoil clássico.',
            categoria: 'Camisas', marca: 'Adidas', sku: 'AD-CAM-001',
            preco_custo: 69.90, preco_venda: 149.90,
        },
    ];

    const tamanhos = ['P', 'M', 'G', 'GG'];
    const cores = ['Preto', 'Branco', 'Vermelho'];

    for (const p of produtos) {
        const margem = ((p.preco_venda - p.preco_custo) / p.preco_venda * 100).toFixed(2);
        const { rows: [prod] } = await pool.query(
            `INSERT INTO produtos (nome, descricao, categoria_id, marca_id, sku, preco_custo, preco_custo_medio, preco_venda, margem_lucro, ativo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) RETURNING id`,
            [p.nome, p.descricao, categoriaIds[p.categoria], marcaIds[p.marca], p.sku, p.preco_custo, p.preco_custo, p.preco_venda, margem]
        );

        // Add variations with stock
        if (p.categoria === 'Tênis') {
            for (const tam of ['38', '39', '40', '41', '42', '43']) {
                await pool.query(
                    `INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)`,
                    [prod.id, tam, 'Preto', Math.floor(Math.random() * 10) + 2]
                );
            }
        } else if (p.categoria === 'Bonés') {
            await pool.query(
                `INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)`,
                [prod.id, 'Único', 'Preto', Math.floor(Math.random() * 15) + 5]
            );
            await pool.query(
                `INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)`,
                [prod.id, 'Único', 'Branco', Math.floor(Math.random() * 15) + 5]
            );
        } else {
            for (const tam of tamanhos) {
                for (const cor of cores) {
                    await pool.query(
                        `INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)`,
                        [prod.id, tam, cor, Math.floor(Math.random() * 10) + 2]
                    );
                }
            }
        }
    }

    // Create sample clients
    const clientes = [
        { nome: 'João Silva', cpf: '12345678901', telefone: '11999990001', email: 'joao@email.com' },
        { nome: 'Maria Santos', cpf: '12345678902', telefone: '11999990002', email: 'maria@email.com' },
        { nome: 'Carlos Oliveira', cpf: '12345678903', telefone: '11999990003', email: 'carlos@email.com' },
    ];

    for (const c of clientes) {
        await pool.query(
            `INSERT INTO clientes (nome, cpf, telefone, email) VALUES ($1, $2, $3, $4)`,
            [c.nome, c.cpf, c.telefone, c.email]
        );
    }

    // Default settings
    const configs = [
        ['nome_loja', 'Apex Imports'],
        ['whatsapp', '5511999999999'],
        ['cnpj', '00.000.000/0001-00'],
        ['endereco', 'São Paulo, SP'],
        ['estoque_minimo_alerta', '5'],
        ['margem_minima_alerta', '20'],
    ];
    for (const [chave, valor] of configs) {
        await pool.query(
            `INSERT INTO configuracoes (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor`,
            [chave, valor]
        );
    }

    console.log('✅ Database seeded successfully!');
    console.log('Admin login: apeximports@gmail.com / apeximports@3245');
    process.exit(0);
}

seed().catch(err => {
    console.error('❌ Seed failed:', err);
    process.exit(1);
});
