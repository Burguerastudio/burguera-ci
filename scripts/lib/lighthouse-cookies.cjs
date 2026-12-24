// Lighthouse CI lo ejecuta antes de medir: pone en Chrome la cookie de acceso a la preview protegida.
// Una cookie solo viaja a su dominio; una cabecera extra iría también a todos los terceros.
const { readFileSync } = require('node:fs');

module.exports = async (browser) => {
  const { cookies } = JSON.parse(readFileSync(process.env.VERCEL_STORAGE_STATE, 'utf8'));
  await browser.setCookie(...cookies);
};
