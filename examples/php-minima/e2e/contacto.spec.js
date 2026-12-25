import { expect, test } from '@playwright/test';

test('el formulario acepta un correo válido', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Correo').fill('persona@example.com');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByRole('status')).toHaveText('Mensaje enviado.');
});

test('el formulario rechaza un correo inválido', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Correo').fill('persona');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByRole('status')).toHaveText('Revisa el correo.');
});

test('una página inexistente responde 404', async ({ page }) => {
  expect((await page.goto('/no-existe'))?.status()).toBe(404);
});

test('el staging cerrado no abre sin credenciales', async ({ browser, baseURL }) => {
  test.skip(!process.env.E2E_HTTP_USER, 'Esta URL no pide autenticación básica.');
  const anonimo = await browser.newContext({ baseURL, httpCredentials: undefined });
  const pagina = await anonimo.newPage();
  expect((await pagina.goto('/'))?.status()).toBe(401);
  await anonimo.close();
});
