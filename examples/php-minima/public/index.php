<?php

// Página de ejemplo. Con EJEMPLO_USUARIO y EJEMPLO_CLAVE pide autenticación básica, como un staging cerrado.

declare(strict_types=1);

require dirname(__DIR__) . '/src/Contacto.php';

use Ejemplo\Contacto;

$usuario = (string) getenv('EJEMPLO_USUARIO');
$clave = (string) getenv('EJEMPLO_CLAVE');
$recibido = ($_SERVER['PHP_AUTH_USER'] ?? '') . ':' . ($_SERVER['PHP_AUTH_PW'] ?? '');
if ($usuario !== '' && !hash_equals("$usuario:$clave", $recibido)) {
    header('WWW-Authenticate: Basic realm="Ejemplo"');
    http_response_code(401);
    exit('Acceso restringido.');
}

if (parse_url((string) $_SERVER['REQUEST_URI'], PHP_URL_PATH) !== '/') {
    http_response_code(404);
    exit('Página no encontrada.');
}

$estado = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $correo = $_POST['correo'] ?? '';
    $valido = is_string($correo) && Contacto::correoValido($correo);
    http_response_code($valido ? 200 : 422);
    $estado = $valido ? 'Mensaje enviado.' : 'Revisa el correo.';
}
?>
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PHP mínima de ejemplo</title>
  <link rel="icon" href="data:,">
</head>
<body>
  <main>
    <h1>PHP mínima</h1>
    <form method="post" action="/" novalidate>
      <p><label for="correo">Correo</label></p>
      <p><input id="correo" name="correo" type="email" autocomplete="email"></p>
      <p><button type="submit">Enviar</button></p>
      <p role="status"><?= htmlspecialchars($estado) ?></p>
    </form>
  </main>
</body>
</html>
