const correoValido = (texto: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto);

const formulario = document.querySelector<HTMLFormElement>('#contacto');
const estado = document.querySelector<HTMLElement>('#estado');

formulario?.addEventListener('submit', (evento) => {
  evento.preventDefault();
  const correo = new FormData(formulario).get('correo');
  if (estado) estado.textContent = typeof correo === 'string' && correoValido(correo) ? 'Mensaje enviado.' : 'Revisa el correo.';
});
