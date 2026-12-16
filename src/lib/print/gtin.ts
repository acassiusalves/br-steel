const EAN_LENGTHS = new Set([8, 12, 13, 14]);
/** Aceita dígitos e os separadores que aparecem em etiqueta e planilha (espaço, ponto e hífen). */
const ONLY_DIGITS_AND_SEPARATORS = /^[\d\s.\-]*$/;

export function onlyDigits(value: string): string {
  return String(value ?? '').replace(/\D/g, '');
}

/** Dígito verificador GTIN (EAN-8, UPC-A, EAN-13, GTIN-14): pesos 3 e 1 a partir da direita. */
function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let index = 0; index < body.length; index += 1) {
    const digit = Number(body[body.length - 1 - index]);
    sum += digit * (index % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function validateEan(value: string): { ok: boolean; digits: string; checkDigitOk: boolean; message?: string } {
  const text = String(value ?? '').trim();
  const digits = onlyDigits(text);
  if (!ONLY_DIGITS_AND_SEPARATORS.test(text)) {
    return { ok: false, digits, checkDigitOk: false, message: 'O EAN deve ter só números.' };
  }
  if (!EAN_LENGTHS.has(digits.length)) {
    return { ok: false, digits, checkDigitOk: false, message: 'O EAN deve ter 8, 12, 13 ou 14 dígitos.' };
  }
  const checkDigitOk = gtinCheckDigit(digits.slice(0, -1)) === Number(digits[digits.length - 1]);
  if (checkDigitOk) return { ok: true, digits, checkDigitOk };
  return { ok: true, digits, checkDigitOk, message: 'O dígito verificador do EAN não confere. Confira o número.' };
}
