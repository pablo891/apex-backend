const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://localhost:5432/apex_imports',
});

async function initializeDatabase() {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

    await pool.query(`
    -- Categorias de Produtos
    CREATE TABLE IF NOT EXISTS categorias (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL UNIQUE,
      descricao TEXT,
      icone TEXT,
      ativo BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Marcas
    CREATE TABLE IF NOT EXISTS marcas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL UNIQUE,
      ativo BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Produtos
    CREATE TABLE IF NOT EXISTS produtos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL,
      descricao TEXT,
      categoria_id UUID REFERENCES categorias(id),
      marca_id UUID REFERENCES marcas(id),
      sku TEXT UNIQUE NOT NULL,
      preco_custo DECIMAL(10,2) DEFAULT 0,
      preco_custo_medio DECIMAL(10,2) DEFAULT 0,
      preco_venda DECIMAL(10,2) DEFAULT 0,
      preco_venda_original DECIMAL(10,2),
      margem_lucro DECIMAL(5,2) DEFAULT 0,
      foto_principal TEXT,
      galeria_fotos JSONB DEFAULT '[]',
      tags JSONB DEFAULT '[]',
      tags_automaticas JSONB DEFAULT '[]',
      ativo BOOLEAN DEFAULT false,
      ultima_venda_em TIMESTAMP,
      total_vendas_mes INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Variações do Produto
    CREATE TABLE IF NOT EXISTS variacoes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      produto_id UUID NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
      tamanho TEXT NOT NULL,
      cor TEXT NOT NULL DEFAULT '',
      estoque INTEGER DEFAULT 0,
      ativo BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Clientes
    CREATE TABLE IF NOT EXISTS clientes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL,
      cpf TEXT UNIQUE,
      telefone TEXT,
      email TEXT,
      endereco_rua TEXT,
      endereco_numero TEXT,
      endereco_bairro TEXT,
      endereco_cidade TEXT,
      endereco_estado TEXT,
      endereco_cep TEXT,
      data_nascimento TEXT,
      tags JSONB DEFAULT '[]',
      total_gasto DECIMAL(10,2) DEFAULT 0,
      observacoes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Vendas
    CREATE TABLE IF NOT EXISTS vendas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      numero_pedido TEXT UNIQUE NOT NULL,
      cliente_id UUID REFERENCES clientes(id),
      subtotal DECIMAL(10,2) DEFAULT 0,
      desconto DECIMAL(10,2) DEFAULT 0,
      valor_total DECIMAL(10,2) DEFAULT 0,
      forma_pagamento TEXT DEFAULT 'pix',
      status_pagamento TEXT DEFAULT 'pendente',
      status_pedido TEXT DEFAULT 'novo',
      observacoes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Itens da Venda
    CREATE TABLE IF NOT EXISTS venda_itens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      venda_id UUID NOT NULL REFERENCES vendas(id) ON DELETE CASCADE,
      produto_id UUID NOT NULL REFERENCES produtos(id),
      variacao_id UUID REFERENCES variacoes(id),
      quantidade INTEGER DEFAULT 1,
      preco_unitario DECIMAL(10,2) DEFAULT 0,
      subtotal DECIMAL(10,2) DEFAULT 0
    );

    -- Despesas
    CREATE TABLE IF NOT EXISTS despesas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      descricao TEXT NOT NULL,
      categoria TEXT DEFAULT 'outros',
      valor DECIMAL(10,2) DEFAULT 0,
      data TEXT NOT NULL,
      recorrente BOOLEAN DEFAULT false,
      periodicidade TEXT,
      status TEXT DEFAULT 'pendente',
      comprovante_url TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Entrada de Produtos (Compra de Fornecedor)
    CREATE TABLE IF NOT EXISTS entradas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      produto_id UUID NOT NULL REFERENCES produtos(id),
      variacao_id UUID REFERENCES variacoes(id),
      quantidade INTEGER DEFAULT 0,
      preco_custo_unitario DECIMAL(10,2) DEFAULT 0,
      fornecedor TEXT,
      nota_fiscal TEXT,
      data_entrada TEXT NOT NULL,
      observacoes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );

    -- Usuários Admin
    CREATE TABLE IF NOT EXISTS usuarios (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nome TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      senha TEXT NOT NULL,
      avatar TEXT,
      role TEXT DEFAULT 'admin',
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    -- Configurações da Loja
    CREATE TABLE IF NOT EXISTS configuracoes (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    -- Saldos Manuais (registro manual de saldo bancário)
    CREATE TABLE IF NOT EXISTS saldos_manuais (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      valor DECIMAL(12,2) NOT NULL,
      data TEXT NOT NULL,
      observacao TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );

    -- Transações Importadas (OFX/CSV)
    CREATE TABLE IF NOT EXISTS transacoes_importadas (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tipo TEXT NOT NULL DEFAULT 'receita',
      descricao TEXT NOT NULL,
      valor DECIMAL(12,2) NOT NULL,
      data TIMESTAMP NOT NULL,
      metodo TEXT,
      origem TEXT DEFAULT 'csv',
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
}

module.exports = { pool, initializeDatabase };
