import { expect, test } from '@playwright/test';

test('navega al aviso legal', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Aviso legal' }).click();
  await expect(page.getByRole('heading', { name: 'Aviso legal' })).toBeVisible();
});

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
