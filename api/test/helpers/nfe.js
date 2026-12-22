/** NF-e de mentira, com chave que fecha: os testes não levam nota de ninguém. */
function key({ number, series, cnpj = '11222333000181' }) {
  const body = `521226${cnpj}55${String(series).padStart(3, '0')}${String(number).padStart(9, '0')}112345678`;
  let sum = 0;
  for (let i = 42, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) {
    sum += (body.charCodeAt(i) - 48) * weight;
  }
  const rest = sum % 11;
  return body + (rest < 2 ? 0 : 11 - rest);
}

function nfe({
  number = 1234, series = 1, items = [{ unit: 'CAB', count: '2.0000' }], total = '15000.00',
  person = false, recipient = 'Frigorífico &amp; Cia', protocol = true, environment = '1', prefix = '', chave,
} = {}) {
  const id = chave ?? key({ number, series, ...(person ? { cnpj: '00012345678909' } : {}) });
  const n = prefix ? `${prefix}:` : '';
  const products = items.map((item, i) => `<${n}det nItem="${i + 1}"><${n}prod><${n}xProd>BOI</${n}xProd><${n}NCM>${item.ncm ?? '01022990'}</${n}NCM><${n}uCom>${item.unit}</${n}uCom><${n}qCom>${item.count}</${n}qCom></${n}prod></${n}det>`).join('');
  const note = `<${n}NFe><${n}infNFe versao="4.00" Id="NFe${id}"><${n}ide><${n}cUF>52</${n}cUF><${n}mod>55</${n}mod><${n}serie>${series}</${n}serie><${n}nNF>${number}</${n}nNF><${n}dhEmi>2026-12-20T10:00:00-03:00</${n}dhEmi><${n}tpAmb>${environment}</${n}tpAmb></${n}ide><${n}emit>${person ? `<${n}CPF>12345678909</${n}CPF>` : `<${n}CNPJ>11222333000181</${n}CNPJ>`}<${n}xNome>Fazenda</${n}xNome></${n}emit><${n}dest><${n}CPF>98765432100</${n}CPF><${n}xNome>${recipient}</${n}xNome></${n}dest>${products}<${n}total><${n}ICMSTot><${n}vNF>${total}</${n}vNF></${n}ICMSTot></${n}total></${n}infNFe></${n}NFe>`;
  return `<?xml version="1.0" encoding="UTF-8"?><${n}nfeProc xmlns${prefix ? `:${prefix}` : ''}="http://www.portalfiscal.inf.br/nfe" versao="4.00">${note}${
    protocol ? `<${n}protNFe><${n}infProt><${n}chNFe>${id}</${n}chNFe><${n}cStat>100</${n}cStat></${n}infProt></${n}protNFe>` : ''}</${n}nfeProc>`;
}

module.exports = { nfe, key };
