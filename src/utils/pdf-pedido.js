const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const formatMoney = (value) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));

const formatDate = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('pt-BR');
};

const sanitizeFilename = (name) =>
    String(name || '')
        .replace(/[\\/:*?"<>|]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();

const extractOrderSequence = (numero) => {
    if (!numero) return '';
    const match = String(numero).match(/(\d+)/g);
    if (!match || match.length === 0) return String(numero);
    return match[match.length - 1];
};

const getConfigMap = async (pool) => {
    const { rows } = await pool.query('SELECT * FROM configuracoes');
    const obj = {};
    rows.forEach(r => { obj[r.chave] = r.valor; });
    return obj;
};

// --- PDF Builder ---

const drawHeader = (doc, { config, venda }) => {
    const startX = doc.page.margins.left;
    let startY = doc.page.margins.top;

    doc.y = startY;

    // Top Left: Store name & CNPJ/Address
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#000000').text(config.nome_loja || 'Apex Imports', startX, startY);

    doc.fontSize(8).font('Helvetica').fillColor('#000000');
    let leftY = doc.y;
    if (config.razao_social) { doc.text(config.razao_social, startX, leftY); leftY += 12; }
    if (config.cnpj) { doc.text(`CNPJ: ${config.cnpj}`, startX, leftY); leftY += 12; }
    if (config.cep) { doc.text(`CEP: ${config.cep}`, startX, leftY); leftY += 12; }
    if (config.endereco) { doc.text(`Endereço: ${config.endereco}`, startX, leftY); leftY += 12; }

    // Top Center: Email and Phone
    let centerY = startY + 16;
    doc.fontSize(8).font('Helvetica-Bold');
    if (config.email) {
        doc.text(config.email, 220, centerY);
        centerY += 12;
    }
    if (config.whatsapp) {
        doc.text(config.whatsapp, 220, centerY);
        centerY += 12;
    }

    // Top Right: Date Box
    const dateText = formatDate(venda.created_at);
    doc.fontSize(8).font('Helvetica-Bold');
    const rightMargin = doc.page.width - doc.page.margins.right;
    const boxWidth = 80;
    const boxX = rightMargin - boxWidth;

    doc.rect(boxX, startY - 2, boxWidth, 16).fillAndStroke('#E5E7EB', '#D1D5DB');
    doc.fillColor('#000000').text(dateText, boxX, startY + 3, { width: boxWidth, align: 'center' });

    doc.y = Math.max(leftY, centerY) + 20;
};

const drawSectionBar = (doc, title, titleSize = 12) => {
    const y = doc.y;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    doc.rect(doc.page.margins.left, y, width, 22).fill('#E5E7EB');
    doc.fillColor('#000000').fontSize(titleSize).font('Helvetica-Bold').text(title, doc.page.margins.left + 8, y + 6);
    doc.y = y + 35; // move below the bar
};

const drawOrderTitle = (doc, venda, config) => {
    const seq = extractOrderSequence(venda.numero_pedido);
    drawSectionBar(doc, `Pedido ${seq}-${new Date(venda.created_at).getFullYear()}`, 14);

    doc.y -= 10; // Move slightly up to put store name directly below
    doc.fontSize(10).font('Helvetica').text(config.nome_loja || 'Apex Imports', doc.page.margins.left + 8, doc.y);
    doc.moveDown(1);

    // Client section
    doc.fontSize(10).font('Helvetica-Bold').text(`Cliente: ${venda.cliente_nome || 'Cliente avulso'}`, doc.page.margins.left, doc.y);
    doc.font('Helvetica').text(venda.cliente_telefone || '', doc.page.margins.left, doc.y);
    doc.moveDown(1.5);
};

const drawBasicInfo = (doc, venda) => {
    if (!venda.observacoes) return;
    drawSectionBar(doc, 'Informações básicas', 12);

    doc.fontSize(10).font('Helvetica-Bold').text('Observações', doc.page.margins.left, doc.y);
    doc.font('Helvetica').text(venda.observacoes, doc.page.margins.left, doc.y);
    doc.moveDown(1.5);
};

const drawItemsTable = (doc, itens, venda) => {
    drawSectionBar(doc, 'Produtos', 12);

    const startX = doc.page.margins.left;
    const rightMargin = doc.page.width - doc.page.margins.right;
    const width = rightMargin - startX;

    const col = {
        desc: startX + 5,
        unid: startX + 220,
        preco: startX + 280,
        qtd: startX + 360,
        total: startX + 410,
    };

    doc.fontSize(8).font('Helvetica-Bold').fillColor('#4B5563');
    doc.text('Descrição', col.desc, doc.y - 10);
    doc.text('Unidade', col.unid, doc.y - 10);
    doc.text('Preço unitário', col.preco, doc.y - 10);
    doc.text('Qtd.', col.qtd, doc.y - 10);
    doc.text('Preço', col.total, doc.y - 10);

    doc.moveTo(startX, doc.y - 1).lineTo(rightMargin, doc.y - 1).strokeColor('#E5E7EB').stroke();
    doc.y += 10;

    itens.forEach(item => {
        const y = doc.y;

        doc.fontSize(9).font('Helvetica-Bold').fillColor('#000000');
        doc.text(item.produto_nome, col.desc, y, { width: 200 });

        // Sub-details
        const subY = doc.y;
        doc.fontSize(8).font('Helvetica').fillColor('#374151');
        if (item.sku) doc.text(`SKU: ${item.sku}`, col.desc, doc.y);
        const vars = [item.tamanho, item.cor].filter(Boolean).join(' - ');
        if (vars) doc.text(`Variação: ${vars}`, col.desc, doc.y);

        doc.fontSize(9).fillColor('#000000');
        doc.text('un.', col.unid, y);
        doc.text(formatMoney(item.preco_unitario), col.preco, y);
        doc.text(String(item.quantidade), col.qtd, y);
        doc.text(formatMoney(item.subtotal || (item.preco_unitario * item.quantidade)), col.total, y, { width: 60, align: 'right' });

        doc.y = Math.max(doc.y, subY + 5) + 8;

        if (doc.y > doc.page.height - 100) {
            doc.addPage();
            doc.y = doc.page.margins.top;
        }
    });

    // Subtotal / Discount rows if applicable
    doc.fontSize(9).font('Helvetica');
    if (venda.desconto && venda.desconto > 0) {
        doc.y += 5;
        doc.text('Subtotal:', startX + 300, doc.y, { width: 100 });
        doc.text(formatMoney(venda.subtotal), col.total, doc.y, { width: 60, align: 'right' });
        doc.y += 3;
        doc.text('Desconto:', startX + 300, doc.y, { width: 100 });
        doc.text('- ' + formatMoney(venda.desconto), col.total, doc.y, { width: 60, align: 'right' });
    }

    doc.y += 10;

    // Total gray bar
    const totalRowY = doc.y;
    doc.rect(startX, totalRowY, width, 20).fill('#E5E7EB');
    doc.fillColor('#000000').fontSize(10).font('Helvetica-Bold').text('Total', startX + 8, totalRowY + 6);
    doc.text(formatMoney(venda.valor_total), col.total, totalRowY + 6, { width: 60, align: 'right' });

    doc.y = totalRowY + 35;
};

const drawPaymentSection = (doc, venda) => {
    drawSectionBar(doc, 'Pagamento', 12);

    const startX = doc.page.margins.left;

    doc.fontSize(9).font('Helvetica-Bold').text('Forma de pagamento', startX, doc.y);
    doc.y -= 10;
    doc.text(String(venda.forma_pagamento || 'PIX').toUpperCase(), startX + 250, doc.y);

    doc.fontSize(8).font('Helvetica').text('Pagamento efetuado nas condições combinadas com o cliente.', startX, doc.y);
    doc.text(`STATUS: ${venda.status_pagamento || 'Pendente'}`, startX + 250, doc.y - 10);

    doc.moveDown(3);
};

const drawFooterSignature = (doc, venda, config) => {
    const pageBottom = doc.page.height - 130;
    if (doc.y > pageBottom) {
        doc.addPage();
    } else {
        doc.y = pageBottom;
    }

    const { width } = doc.page;
    const centerX = width / 2;

    doc.fontSize(9).font('Helvetica-Bold').text(formatDate(venda.created_at), 0, doc.y, { align: 'center' });
    doc.moveDown(1.5);

    const lineW = 200;
    const startX = centerX - (lineW / 2);
    const lineY = doc.y;
    doc.moveTo(startX, lineY).lineTo(centerX + (lineW / 2), lineY).strokeColor('#000000').stroke();

    doc.y += 5;
    doc.fontSize(9).font('Helvetica-Bold').text(config.nome_loja || 'Apex Imports', 0, doc.y, { align: 'center' });
    if (config.razao_social) {
        doc.fontSize(8).font('Helvetica').text(config.razao_social, 0, doc.y, { align: 'center' });
    }
};

const buildPdf = ({ venda, itens, config, logoPath, res }) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 40, bottom: 40, left: 40, right: 40 }, bufferPages: true });
    doc.pipe(res);

    drawHeader(doc, { config, venda });
    drawOrderTitle(doc, venda, config);
    drawBasicInfo(doc, venda);
    drawItemsTable(doc, itens, venda);
    drawPaymentSection(doc, venda);
    drawFooterSignature(doc, venda, config);

    // Page numbers
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.fontSize(8).font('Helvetica')
            .fillColor('#000000')
            .text(`Página ${i + 1}/${range.count}`,
                doc.page.margins.left,
                doc.page.height - 25,
                { align: 'right', width: doc.page.width - doc.page.margins.left - doc.page.margins.right });
    }

    doc.end();
};

const buildPdfFilename = (venda) => {
    const seq = extractOrderSequence(venda.numero_pedido);
    const nome = sanitizeFilename(venda.cliente_nome || 'Cliente');
    return sanitizeFilename(`Pedido n. ${seq} - ${nome}.pdf`);
};

module.exports = { buildPdf, buildPdfFilename, getConfigMap };
