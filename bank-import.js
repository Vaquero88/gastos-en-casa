(function () {
  'use strict';

  const MONTHS_ES = {
    ene: 1, enero: 1, feb: 2, febrero: 2, mar: 3, marzo: 3, abr: 4, abril: 4,
    may: 5, mayo: 5, jun: 6, junio: 6, jul: 7, julio: 7, ago: 8, agosto: 8,
    sep: 9, sept: 9, septiembre: 9, oct: 10, octubre: 10, nov: 11, noviembre: 11,
    dic: 12, diciembre: 12,
  };
  let parsedRows = [];

  function normalize(value = '') {
    return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-ES').trim();
  }
  function decodeEntities(value) {
    const node = document.createElement('textarea');
    node.innerHTML = value;
    return node.value;
  }
  function plainText(source) {
    let text = String(source || '');
    if (/<(?:table|tr|td|th)\b/i.test(text)) {
      text = text.replace(/<\s*br\s*\/?\s*>/gi, '\n')
        .replace(/<\s*\/\s*(?:td|th)\s*>/gi, '\t')
        .replace(/<\s*\/\s*tr\s*>/gi, '\n')
        .replace(/<[^>]*>/g, ' ');
      text = decodeEntities(text);
    }
    text = text.replace(/<\s*br\s*\/?\s*>/gi, '\n');
    if (/&(?:amp|nbsp|lt|gt|quot|#\d+);/i.test(text)) text = decodeEntities(text);
    return text.replace(/\r/g, '').replace(/\u00a0/g, ' ');
  }
  function parseDate(value = '') {
    const text = normalize(value).replace(/fecha de operacion\s*:?/g, '').trim();
    let match = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (match) return `${match[1]}-${String(match[2]).padStart(2, '0')}-${String(match[3]).padStart(2, '0')}`;
    match = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
    if (match) return `${match[3]}-${String(match[2]).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`;
    match = text.match(/\b(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})\b/);
    if (match) {
      const month = MONTHS_ES[match[2].slice(0, 3)] || MONTHS_ES[match[2]];
      if (month) return `${match[3]}-${String(month).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`;
    }
    return '';
  }
  function moneyValues(value = '') {
    const text = String(value).replace(/[−–]/g, '-').replace(/[＋]/g, '+');
    const number = '(?:\\d{1,3}(?:[.\\s]\\d{3})+|\\d+)';
    const matches = [...text.matchAll(new RegExp(`([+-]?\\s*(?:${number}(?:,\\d{1,2}|\\.\\d{1,2})|${number}(?=\\s*€)))\\s*(?:€|eur(?:os?)?)?`, 'gi'))];
    return matches.map(match => {
      const token = match[1].replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
      const number = Number(token);
      return Number.isFinite(number) ? number : null;
    }).filter(value => value !== null);
  }
  function explicitAmountSign(value = '') {
    const text = String(value).replace(/[−–]/g, '-').replace(/[＋]/g, '+');
    const match = text.match(/([+-])\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,\d{1,2}|\.\d{1,2})?\s*(?:€|eur)/i);
    return match ? (match[1] === '-' ? -1 : 1) : 0;
  }
  function headersForRow(cells) {
    const headers = cells.map(normalize);
    const find = patterns => headers.findIndex(header => patterns.some(pattern => pattern.test(header)));
    return {
      description: find([/concepto/, /descripcion/, /detalle/, /movimiento/]),
      operationDate: find([/fecha.*operacion/, /operacion.*fecha/]),
      date: find([/^fecha$/, /fecha.*movimiento/, /fecha.*valor/]),
      amount: find([/^importe$/, /^valor$/, /^cantidad$/]),
      debit: find([/^cargo$/, /^debe$/]),
      credit: find([/^abono$/, /^haber$/]),
      income: find([/^ingresos?$/]),
      expense: find([/^gastos?$/]),
      type: find([/^tipo$/, /ing.?gastos?/, /^naturaleza$/]),
      category: find([/^categoria$/]),
      subcategory: find([/sub.?categoria/]),
      balance: find([/^saldo/, /saldo.*resultante/]),
      person: find([/persona/, /quien.*aporta/, /titular/]),
    };
  }
  function isHeader(cells) {
    const h = headersForRow(cells);
    const hasAmountColumn = [h.amount, h.debit, h.credit, h.income, h.expense].some(index => index >= 0);
    return h.description >= 0 && hasAmountColumn && (h.date >= 0 || h.operationDate >= 0);
  }
  function isTableSeparator(cells) {
    return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell.trim()));
  }
  function parseUnheadedPipeRows(rows) {
    return rows.filter(cells => !isTableSeparator(cells) && cells.some(Boolean)).map(cells => {
      const clean = cells.map(cell => cell.trim());
      const dates = clean.map((cell, index) => ({ value: parseDate(cell), index, operation: /fecha\s+de\s+operaci[oó]n/i.test(cell) })).filter(item => item.value);
      const operationDate = dates.find(item => item.operation)?.value || '';
      const postedDate = dates.find(item => !item.operation)?.value || '';
      const date = operationDate || postedDate;
      const monetaryCells = clean.map((cell, index) => ({ value: moneyValues(cell)[0], index })).filter(item => item.value !== undefined);
      const amount = monetaryCells[0]?.value ?? null;
      const amountSign = monetaryCells.length ? explicitAmountSign(clean[monetaryCells[0].index]) : 0;
      const nonEmptyText = clean.filter(cell => cell && !parseDate(cell) && moneyValues(cell).length === 0);
      const description = nonEmptyText[0] || '';
      const personCell = nonEmptyText.find(cell => /sheila|tito|vaquero|varios/i.test(cell)) || '';
      const person = /sheila/i.test(personCell) ? 'Sheila' : /tito|vaquero/i.test(personCell) ? 'Tito' : /varios/i.test(personCell) ? 'Varios' : '';
      const knownCategory = Object.entries(CATEGORIES || {}).flatMap(([category, subcategories]) => [
        { category, subcategory: '' }, ...subcategories.map(subcategory => ({ category, subcategory })),
      ]).find(item => clean.some(cell => normalize(cell) === normalize(item.subcategory || item.category)));
      return {
        description, date, postedDate, operationDate, amount, amountSign,
        person, category: knownCategory?.category || '', subcategory: knownCategory?.subcategory || '',
        raw: clean.join(' | '),
      };
    });
  }
  function parseTable(text) {
    const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
    const hasPipeRows = lines.some(line => line.includes('|'));
    const rows = lines.map(line => {
      if (line.includes('|')) return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
      return line.split('\t').map(cell => cell.trim());
    }).filter(cells => cells.some(Boolean) && !isTableSeparator(cells));
    const headerIndex = rows.findIndex(isHeader);
    if (headerIndex < 0) return hasPipeRows ? parseUnheadedPipeRows(rows) : null;
    const headers = headersForRow(rows[headerIndex]);
    const dataRows = rows.slice(headerIndex + 1);
    return dataRows.filter(cells => !isTableSeparator(cells)).map(cells => {
      const get = index => index >= 0 ? (cells[index] || '').trim() : '';
      const amtCell = get(headers.amount);
      const amountVals = moneyValues(amtCell);
      const debit = moneyValues(get(headers.debit))[0];
      const credit = moneyValues(get(headers.credit))[0];
      const incomeValue = moneyValues(get(headers.income))[0];
      const expenseValue = moneyValues(get(headers.expense))[0];
      let amountSign = 0;
      let amount = amountVals[0] ?? null;
      if (expenseValue !== undefined) { amount = -Math.abs(expenseValue); amountSign = -1; }
      else if (incomeValue !== undefined) { amount = Math.abs(incomeValue); amountSign = 1; }
      else if (get(headers.debit)) { amount = -Math.abs(debit); amountSign = -1; }
      else if (get(headers.credit)) { amount = Math.abs(credit); amountSign = 1; }
      else amountSign = explicitAmountSign(amtCell);
      return {
        description: get(headers.description), date: parseDate(get(headers.operationDate)) || parseDate(get(headers.date)),
        postedDate: parseDate(get(headers.date)), operationDate: parseDate(get(headers.operationDate)),
        amount, amountSign, typeText: get(headers.type) || (expenseValue !== undefined ? 'gasto' : incomeValue !== undefined ? 'ingreso' : ''), category: get(headers.category), subcategory: get(headers.subcategory),
        person: get(headers.person), raw: cells.join(' | '),
      };
    });
  }
  function parseFlat(text) {
    const tokens = text.split(/[\n\t]+/).map(token => token.trim()).filter(Boolean);
    const rows = [];
    let current = { description: '', postedDate: '', operationDate: '', person: '', values: [], amountSign: 0, rawParts: [] };
    const hasMoney = row => row.values.length > 0;
    const flush = () => {
      if (current.description || current.postedDate || current.operationDate || current.values.length) {
        rows.push({
          description: current.description.trim(),
          date: current.operationDate || current.postedDate,
          postedDate: current.postedDate,
          operationDate: current.operationDate,
          person: current.person,
          amount: current.values.length ? current.values[0] : null,
          amountSign: current.amountSign,
          raw: current.rawParts.join(' | '),
        });
      }
      current = { description: '', postedDate: '', operationDate: '', person: '', values: [], amountSign: 0, rawParts: [] };
    };
    for (const token of tokens) {
      const normalized = normalize(token);
      const opMatch = token.match(/fecha\s+de\s+operaci[oó]n\s*:?\s*(.*)/i);
      if (opMatch) {
        if (hasMoney(current) && current.operationDate) flush();
        const foundDate = parseDate(opMatch[1] || token);
        current.operationDate = foundDate || current.operationDate;
        current.rawParts.push(token);
        continue;
      }
      const foundDate = parseDate(token);
      if (foundDate) {
        if (current.postedDate && hasMoney(current)) flush();
        if (!current.postedDate) current.postedDate = foundDate;
        else current.description += ` ${token}`;
        current.rawParts.push(token);
        continue;
      }
      const amounts = moneyValues(token);
      if (amounts.length) {
        if (!current.description && !current.postedDate && rows.length === 0 && /saldo/i.test(normalized)) continue;
        if (!current.values.length) current.amountSign = explicitAmountSign(token);
        current.values.push(...amounts);
        current.rawParts.push(token);
        if (current.values.length >= 2 && current.postedDate) flush();
        continue;
      }
      if (hasMoney(current) && current.postedDate) flush();
      if (/^(cuenta|iban|numero de cuenta)\b/i.test(normalized)) {
        current.rawParts.push(token);
        continue;
      }
      if (/^(caixabank|concepto|fecha|saldo|movimientos?)\s*:?$/i.test(normalized)) continue;
      if (current.postedDate && !hasMoney(current)) {
        if (/sheila/.test(normalized)) current.person = 'Sheila';
        else if (/tito|vaquero/.test(normalized)) current.person = 'Tito';
        else if (/varios/.test(normalized)) current.person = 'Varios';
        if (current.person) {
          current.rawParts.push(token);
          continue;
        }
        flush();
        current.description = token;
        current.rawParts.push(token);
        continue;
      }
      current.description += `${current.description ? ' ' : ''}${token}`;
      current.rawParts.push(token);
    }
    flush();
    return rows;
  }
  function classify(row) {
    const desc = normalize(row.description);
    const typeLabel = normalize(row.typeText || '');
    const explicitIncome = /^(ingreso|ingresos|abono|haber|recibido|transferencia recibida)$/.test(typeLabel);
    const explicitExpense = /^(gasto|gastos|cargo|debe|recibo|compra)$/.test(typeLabel);
    const signedAmount = Number(row.amount);
    const hasSignedAmount = Number.isFinite(signedAmount) && signedAmount !== 0;
    const incomeText = /abono|ingreso|nomina|transferencia recibida|bizum recibido|devolucion/.test(desc);
    const categoryKey = normalize(row.category || '');
    const knownExpenseCategory = Object.keys(CATEGORIES).some(category => normalize(category) === categoryKey);
    const incomeCategory = /^(aportacion|ingresos?)$/.test(categoryKey);
    const expenseText = /cargo|recibo|compra|tarjeta|hipoteca|supermercado|mercadona|carrefour|pizzeria|restaurante|gasolinera/.test(desc);
    // Los extractos bancarios no siempre reflejan de forma consistente el signo
    // o la naturaleza del movimiento. Por seguridad, proponer gasto y dejar que
    // la persona lo cambie a ingreso desde la vista previa si corresponde.
    let type = 'gasto';
    let category = row.category || '';
    let subcategory = row.subcategory || '';
    let person = row.person || '';
    if (type === 'ingreso') {
      category = 'Aportación';
      const contributor = normalize(`${person} ${row.description}`);
      person = /sheila/.test(contributor) ? 'Sheila' : /tito|vaquero/.test(contributor) ? 'Tito' : /varios/.test(contributor) ? 'Varios' : 'Varios';
      subcategory = person;
    } else if (!category) {
      const rules = [
        [/hipoteca|pres\.\s*\d|prestamo hipotecario/, 'Fijos', 'Hipoteca'],
        [/prestamo.*conchi|conchi/, 'Fijos', 'Préstamo Conchi'],
        [/ahorros? hucha|hucha compartida/, 'Fijos', 'Ahorros Hucha'],
        [/comunidad|prop\.?\s*lope|recibo de fincas/, 'Fijos', 'Comunidad'],
        [/ibi|basura/, 'Fijos', 'IBI y basura'],
        [/luz|electricidad|totalener|red electrica/, 'Fijos', 'Electricidad'],
        [/agua|canal de isabel/, 'Fijos', 'Agua'],
        [/gas|redexis|butano/, 'Fijos', 'Gas'],
        [/vodafone|lowi|movistar|orange|jazztel|internet/, 'Fijos', 'Comunicaciones'],
        [/mercadona|carrefour|expjavea|xpjavea|xpjavia|javea|dia\b|lidl|aldi|eroski|supermercado|hipercor/, 'Comida', 'Supermercado'],
        [/burger|king|pizza|pizzeria|domino|just eat|glovo|uber eats|telepizza/, 'Comida', 'Comida domicilio'],
        [/gasolinera|repsol|cepsa|shell|bp\b|combustible|cargador/, 'Transporte', 'Combustible'],
        [/farmacia|medicamento|clinica|dentista/, 'Salud', 'Servicios'],
        [/masaje|restaurante|caf[eé]|desayuno|bar\b|heladeria|tomar algo|ocio/, 'Ocio', 'Tomar algo'],
      ];
      const match = rules.find(([pattern]) => pattern.test(desc));
      [category, subcategory] = match ? match.slice(1) : ['Otros', 'Otros'];
    }
    if (type === 'gasto' && (!CATEGORIES?.[category]?.includes(subcategory))) {
      category = 'Otros'; subcategory = 'Otros';
    }
    const amount = Math.abs(Number(row.amount));
    return { ...row, type, category, subcategory, person, amount: Number.isFinite(amount) ? amount : null };
  }
  function parseBankText(source) {
    const text = plainText(source);
    const tableRows = parseTable(text);
    const sourceRows = tableRows || parseFlat(text);
    const rows = sourceRows.map(classify);
    rows.forEach((row, index) => {
      row.index = index;
      row.missing = [];
      if (!row.description) row.missing.push('concepto');
      if (!row.date) row.missing.push('fecha');
      if (row.amount === null || !Number.isFinite(row.amount)) row.missing.push('importe');
      if (row.type === 'gasto' && !row.category) row.missing.push('categoría');
      if (row.type === 'ingreso' && !row.person) row.person = 'Varios';
      row.warnings = [];
      if (!row.category || row.category === 'Otros') row.warnings.push('Categoría por revisar');
      if (row.operationDate) row.dateSource = 'Fecha de operación';
      else if (row.postedDate) row.dateSource = 'Fecha del movimiento';
    });
    return { rows, errors: rows.flatMap((row, index) => row.missing.length ? [`Movimiento ${index + 1}: falta ${row.missing.join(', ')}.`] : []) };
  }
  function dateDistance(a, b) {
    const one = Date.parse(`${a}T12:00:00Z`), two = Date.parse(`${b}T12:00:00Z`);
    return Number.isFinite(one) && Number.isFinite(two) ? Math.abs(one - two) / 86400000 : Infinity;
  }
  function findDuplicate(row, existing) {
    const candidates = (existing || []).filter(item => item.type === row.type
      && Math.round(Math.abs(Number(item.amount)) * 100) === Math.round(Math.abs(Number(row.amount)) * 100)
      && dateDistance(item.date, row.date) <= 1);
    return candidates.sort((a, b) => dateDistance(a.date, row.date) - dateDistance(b.date, row.date))[0] || null;
  }
  function categoryLabel(category = '') {
    return category === 'Comida' ? 'Alimentación y consumo' : category;
  }
  function escapeHtml(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
  }
  function categoryMatches(query) {
    const term = normalize(query);
    if (!term) return [];
    return Object.entries(CATEGORIES).flatMap(([category, subcategories]) => subcategories.map(subcategory => ({ category, subcategory })))
      .filter(item => normalize(categoryLabel(item.category)).includes(term) || normalize(item.subcategory).includes(term))
      .sort((a, b) => {
        const aName = normalize(a.subcategory), bName = normalize(b.subcategory);
        const aRank = aName === term ? 0 : aName.startsWith(term) ? 1 : normalize(categoryLabel(a.category)) === term ? 2 : 3;
        const bRank = bName === term ? 0 : bName.startsWith(term) ? 1 : normalize(categoryLabel(b.category)) === term ? 2 : 3;
        return aRank - bRank || a.category.localeCompare(b.category, 'es') || a.subcategory.localeCompare(b.subcategory, 'es');
      }).slice(0, 8);
  }
  function renderCategorySuggestions(rowElement, query) {
    const list = rowElement.querySelector('.bank-import-category-suggestions');
    const input = rowElement.querySelector('[data-field="categorySearch"]');
    if (!query.trim() || parsedRows[Number(rowElement.dataset.importRow)]?.type === 'ingreso') {
      list.hidden = true; list.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); return;
    }
    const options = categoryMatches(query);
    list.innerHTML = options.length ? options.map(item => `<button type="button" class="bank-import-category-option" role="option" data-category-choice="${escapeHtml(item.category)}" data-subcategory-choice="${escapeHtml(item.subcategory)}"><strong>${escapeHtml(categoryLabel(item.category))}</strong><span>· ${escapeHtml(item.subcategory)}</span></button>`).join('')
      : '<span class="bank-import-category-empty">No hay coincidencias.</span>';
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  function updateCategoryField(rowElement, row) {
    const input = rowElement.querySelector('[data-field="categorySearch"]');
    const person = rowElement.querySelector('[data-field="person"]');
    const personField = person.closest('.bank-import-field');
    const categoryField = rowElement.querySelector('.bank-import-category-field');
    const categorySelect = rowElement.querySelector('[data-field="category"]');
    const subcategorySelect = rowElement.querySelector('[data-field="subcategory"]');
    if (row.type === 'ingreso') {
      categoryField.hidden = true;
      personField.hidden = false;
      return;
    }
    categoryField.hidden = false;
    personField.hidden = true;
    input.placeholder = 'Buscar, por ejemplo, tomar algo';
    categorySelect.value = row.category;
    subcategorySelect.innerHTML = (CATEGORIES[row.category] || []).map(value => `<option value="${escapeHtml(value)}" ${value === row.subcategory ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('');
    if (!CATEGORIES[row.category]?.includes(row.subcategory)) {
      row.subcategory = CATEGORIES[row.category]?.[0] || 'Otros';
      subcategorySelect.value = row.subcategory;
    }
    rowElement.querySelector('.bank-import-category-picked').textContent = `${categoryLabel(row.category || 'Otros')} · ${row.subcategory || 'Otros'}`;
    rowElement.querySelector('.bank-import-category-suggestions').hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }
  function categoryOptions(selected) {
    return Object.keys(CATEGORIES).map(category => `<option value="${escapeHtml(category)}" ${category === selected ? 'selected' : ''}>${escapeHtml(categoryLabel(category))}</option>`).join('');
  }
  function renderRow(row, index) {
    const duplicate = row.duplicate;
    const unready = row.missing.length > 0;
    return `<article class="bank-import-row ${duplicate ? 'is-duplicate' : ''} ${unready ? 'is-incomplete' : ''}" data-import-row="${index}">
      <label class="bank-import-select"><input type="checkbox" data-field="selected" ${row.selected ? 'checked' : ''} ${unready ? 'disabled' : ''} aria-label="Importar ${escapeHtml(row.description || `movimiento ${index + 1}`)}"></label>
      <label class="bank-import-field bank-import-concept"><span>Concepto</span><input data-field="description" value="${escapeHtml(row.description)}" maxlength="120"></label>
      <label class="bank-import-field"><span>Fecha</span><input data-field="date" type="date" value="${escapeHtml(row.date)}"></label>
      <label class="bank-import-field"><span>Tipo</span><select data-field="type"><option value="gasto" ${row.type === 'gasto' ? 'selected' : ''}>Gasto</option><option value="ingreso" ${row.type === 'ingreso' ? 'selected' : ''}>Ingreso</option></select></label>
      <div class="bank-import-category-field" ${row.type === 'ingreso' ? 'hidden' : ''}>
        <label class="bank-import-field"><span>Buscar categoría o subcategoría</span><input data-field="categorySearch" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="Buscar, por ejemplo, tomar algo" autocomplete="off"></label>
        <div class="bank-import-category-suggestions" role="listbox" hidden></div>
        <div class="bank-import-category-manual"><label class="bank-import-field"><span>Categoría</span><select data-field="category">${categoryOptions(row.category)}</select></label><label class="bank-import-field"><span>Subcategoría</span><select data-field="subcategory"></select></label></div>
        <span class="bank-import-category-picked">${escapeHtml(`${categoryLabel(row.category)} · ${row.subcategory}`)}</span>
      </div>
      <label class="bank-import-field" ${row.type === 'ingreso' ? '' : 'hidden'}><span>Quién aporta</span><select data-field="person"><option value="Tito" ${row.person === 'Tito' ? 'selected' : ''}>Tito</option><option value="Sheila" ${row.person === 'Sheila' ? 'selected' : ''}>Sheila</option><option value="Varios" ${row.person !== 'Tito' && row.person !== 'Sheila' ? 'selected' : ''}>Varios</option></select></label>
      <label class="bank-import-field"><span>Importe (€)</span><input data-field="amount" type="number" step="0.01" min="0" value="${row.amount ?? ''}"></label>
      ${duplicate ? `<p class="bank-import-note duplicate-note">Posible duplicado: «${escapeHtml(duplicate.description)}», ${escapeHtml(duplicate.date)} (${dateDistance(duplicate.date, row.date)} día(s)).</p>` : ''}
      ${row.missing.length ? `<p class="bank-import-note error-note">Falta: ${escapeHtml(row.missing.join(', '))}. Corrige los datos antes de importar.</p>` : ''}
      ${row.warnings.length ? `<p class="bank-import-note warning-note">${escapeHtml(row.warnings.join(' · '))}</p>` : ''}
    </article>`;
  }
  function applyCategoryChoice(rowElement, category, subcategory) {
    const row = parsedRows[Number(rowElement.dataset.importRow)];
    row.category = category;
    row.subcategory = subcategory;
    const input = rowElement.querySelector('[data-field="categorySearch"]');
    input.value = '';
    input.setAttribute('aria-expanded', 'false');
    updateCategoryField(rowElement, row);
    if (category === 'Otros') {
      let note = rowElement.querySelector('.warning-note');
      if (!note) { note = document.createElement('p'); note.className = 'bank-import-note warning-note'; rowElement.append(note); }
      note.textContent = 'Categoría por revisar';
    } else rowElement.querySelector('.warning-note')?.remove();
    renderStatus();
  }
  function renderStatus() {
    const selected = parsedRows.filter(row => row.selected && !row.missing.length).length;
    document.getElementById('bankImportCount').textContent = `${parsedRows.length} movimientos · ${selected} seleccionados`;
    document.getElementById('bankImportConfirm').disabled = !selected || parsedRows.some(row => row.selected && row.missing.length);
  }
  function refreshDuplicateFlags() {
    const seen = [...(db?.movements || [])];
    parsedRows.forEach((row, index) => {
      const element = document.querySelector(`[data-import-row="${index}"]`);
      const duplicate = findDuplicate(row, seen);
      row.duplicate = duplicate;
      if (duplicate) {
        row.selected = false;
        if (element) {
          element.classList.add('is-duplicate');
          element.querySelector('[data-field="selected"]').checked = false;
          let note = element.querySelector('.duplicate-note');
          if (!note) { note = document.createElement('p'); note.className = 'bank-import-note duplicate-note'; element.append(note); }
          note.textContent = `Posible duplicado: «${duplicate.description}», ${duplicate.date} (${dateDistance(duplicate.date, row.date)} día(s)).`;
        }
      } else if (element) {
        element.classList.remove('is-duplicate');
        element.querySelector('.duplicate-note')?.remove();
      }
      seen.push(row);
    });
  }
  function renderPreview() {
    const container = document.getElementById('bankImportPreview');
    container.innerHTML = parsedRows.map(renderRow).join('');
    parsedRows.forEach((row, index) => updateCategoryField(container.querySelector(`[data-import-row="${index}"]`), row));
    container.hidden = false;
    document.getElementById('bankImportTextWrap').classList.add('is-collapsed');
    document.getElementById('bankImportEditText').hidden = false;
    renderStatus();
  }
  function analyze() {
    const source = document.getElementById('bankImportText').value;
    const result = parseBankText(source);
    if (!result.rows.length) {
      document.getElementById('bankImportFeedback').textContent = 'No he encontrado movimientos. Pega el extracto como tabla, TSV o texto con concepto, fecha e importe.';
      document.getElementById('bankImportFeedback').className = 'bank-import-feedback error-note';
      return;
    }
    const seen = [];
    parsedRows = result.rows.map(row => {
      const duplicate = findDuplicate(row, [...(db?.movements || []), ...seen]);
      const analyzed = { ...row, selected: !duplicate && !row.missing.length, duplicate };
      seen.push(analyzed);
      return analyzed;
    });
    const feedback = document.getElementById('bankImportFeedback');
    feedback.textContent = result.errors.length
      ? `${result.errors.join(' ')} Corrige el texto o los campos marcados antes de importar.`
      : `He analizado ${parsedRows.length} movimiento(s). Se ha usado la fecha de operación cuando estaba disponible; el saldo de la cuenta se ignora.`;
    feedback.className = `bank-import-feedback ${result.errors.length ? 'error-note' : 'success-note'}`;
    renderPreview();
  }
  function syncRow(rowElement, field) {
    const row = parsedRows[Number(rowElement.dataset.importRow)];
    const input = rowElement.querySelector(`[data-field="${field}"]`);
    if (field === 'selected') row.selected = input.checked;
    else if (field === 'amount') row.amount = input.value === '' ? null : Number(input.value);
    else if (field === 'person') { row.person = input.value; row.subcategory = input.value; }
    else if (field === 'category') { row.category = input.value; row.subcategory = CATEGORIES[row.category]?.[0] || 'Otros'; updateCategoryField(rowElement, row); }
    else if (field === 'subcategory') { row.subcategory = input.value; rowElement.querySelector('.bank-import-category-picked').textContent = `${categoryLabel(row.category)} · ${row.subcategory}`; }
    else if (field === 'categorySearch') return;
    else row[field] = input.value;
    if (field === 'type' && row.type === 'ingreso') {
      row.category = 'Aportación'; row.person = row.person || 'Varios'; row.subcategory = row.person;
    }
    if (field === 'type' && row.type === 'gasto' && row.category === 'Aportación') {
      row.category = 'Otros'; row.subcategory = 'Otros';
    }
    if (field === 'type' || field === 'person') updateCategoryField(rowElement, row);
    if (field === 'description' || field === 'date' || field === 'amount' || field === 'type') {
      row.missing = row.missing.filter(value => !['concepto', 'fecha', 'importe'].includes(value));
      if (!row.description.trim()) row.missing.push('concepto');
      if (!row.date) row.missing.push('fecha');
      if (row.amount === null || !Number.isFinite(row.amount)) row.missing.push('importe');
      rowElement.classList.toggle('is-incomplete', row.missing.length > 0);
      rowElement.querySelector('[data-field="selected"]').disabled = row.missing.length > 0;
      refreshDuplicateFlags();
    }
    renderStatus();
  }
  async function saveSelected() {
    const ready = parsedRows.filter(row => row.selected && !row.missing.length);
    if (!ready.length || !currentMember || currentMember.rol !== 'admin') return;
    if (!window.confirm(`¿Importar ${ready.length} movimiento(s)?`)) return;
    const button = document.getElementById('bankImportConfirm');
    button.disabled = true;
    button.textContent = 'Importando…';
    let saved = 0;
    const errors = [];
    for (const row of ready) {
      const [year, month] = row.date.split('-').map(Number);
      const person = row.type === 'ingreso' ? (row.person || row.subcategory || 'Varios') : null;
      const movement = {
        id: crypto.randomUUID(), date: row.date, periodYear: year, periodMonth: month,
        description: row.description.trim(), type: row.type,
        category: row.type === 'ingreso' ? 'Aportación' : row.category,
        subcategory: row.type === 'ingreso' ? person : row.subcategory,
        person, amount: Math.abs(Number(row.amount)), notes: '', fixedTemplateId: null, createdAt: Date.now(),
      };
      try {
        await requestApi('createMovement', { movement });
        saved++;
      } catch (error) {
        errors.push(`${row.description}: ${error.message}`);
      }
    }
    try { await refreshMovements(); } catch (error) { errors.push(`No se pudo actualizar la lista: ${error.message}`); }
    const lastSaved = ready[ready.length - 1];
    if (saved && lastSaved?.date) {
      const [lastYear, lastMonth] = lastSaved.date.split('-').map(Number);
      selectedYear = lastYear; selectedMonth = lastMonth - 1;
      render();
    }
    const dialog = document.getElementById('bankImportDialog');
    if (saved && !errors.length) {
      dialog.close();
      toast(`Se han importado ${saved} movimiento(s).`);
    } else {
      document.getElementById('bankImportFeedback').textContent = `${saved} importado(s). ${errors.join(' · ')}`;
      document.getElementById('bankImportFeedback').className = 'bank-import-feedback error-note';
    }
    button.disabled = false;
    button.textContent = 'Confirmar importación';
  }
  function init() {
    const dialog = document.getElementById('bankImportDialog');
    if (!dialog) return;
    document.getElementById('importBankText').addEventListener('click', () => {
      if (currentMember?.rol !== 'admin') return;
      parsedRows = [];
      document.getElementById('bankImportPreview').hidden = true;
      document.getElementById('bankImportFeedback').textContent = '';
      document.getElementById('bankImportTextWrap').classList.remove('is-collapsed');
      document.getElementById('bankImportEditText').hidden = true;
      document.getElementById('bankImportText').value = '';
      dialog.showModal();
    });
    document.getElementById('closeBankImport').addEventListener('click', () => dialog.close());
    document.getElementById('cancelBankImport').addEventListener('click', () => dialog.close());
    document.getElementById('bankImportAnalyze').addEventListener('click', analyze);
    document.getElementById('bankImportEditText').addEventListener('click', () => {
      document.getElementById('bankImportTextWrap').classList.remove('is-collapsed');
      document.getElementById('bankImportText').focus();
    });
    document.getElementById('bankImportPreview').addEventListener('change', event => {
      const rowElement = event.target.closest('[data-import-row]');
      const field = event.target.dataset.field;
      if (rowElement && field) syncRow(rowElement, field);
    });
    document.getElementById('bankImportPreview').addEventListener('input', event => {
      const rowElement = event.target.closest('[data-import-row]');
      if (rowElement && event.target.dataset.field === 'categorySearch') renderCategorySuggestions(rowElement, event.target.value);
    });
    document.getElementById('bankImportPreview').addEventListener('click', event => {
      const option = event.target.closest('[data-category-choice]');
      const rowElement = event.target.closest('[data-import-row]');
      if (option && rowElement) applyCategoryChoice(rowElement, option.dataset.categoryChoice, option.dataset.subcategoryChoice);
    });
    document.getElementById('bankImportConfirm').addEventListener('click', saveSelected);
  }
  window.CasaBankImporter = { parse: parseBankText, dateDistance, findDuplicate };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

