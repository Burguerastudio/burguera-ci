<?php

// Espera a la base de datos efímera del job, crea la base y el usuario de pruebas y publica sus datos
// en las variables de entorno que haya elegido el repo.
// El usuario puede crear y borrar bases: muchos tests de integración hacen una por prueba. Es un
// contenedor que desaparece al acabar el job, sin datos reales.
// Variables: BASE_PUERTO, BASE_RAIZ_CLAVE, BASE_USUARIO, BASE_CLAVE, BASE_NOMBRE, BASE_ESPERA (segundos),
// y VAR_HOST, VAR_PUERTO, VAR_USUARIO, VAR_CLAVE y VAR_NOMBRE con los nombres de las variables (vacío, no se publica).

declare(strict_types=1);

// 127.0.0.1 y no localhost: con localhost, PHP busca un socket local en vez del puerto del contenedor.
const ANFITRION = '127.0.0.1';

function entorno(string $nombre, string $defecto = ''): string
{
    $valor = getenv($nombre);
    return $valor === false || $valor === '' ? $defecto : $valor;
}

function fallar(string $mensaje): never
{
    echo "::error::$mensaje\n";
    exit(1);
}

function conectar(string $puerto, string $clave, int $espera): PDO
{
    $limite = time() + $espera;
    while (true) {
        try {
            return new PDO('mysql:host=' . ANFITRION . ";port=$puerto", 'root', $clave, [PDO::ATTR_TIMEOUT => 5]);
        } catch (PDOException $e) {
            if (time() >= $limite) {
                fallar("La base de datos no responde tras $espera segundos (código {$e->getCode()}). Revisa database-image.");
            }
            sleep(1);
        }
    }
}

$puerto = entorno('BASE_PUERTO', '3306');
$usuario = entorno('BASE_USUARIO');
$clave = entorno('BASE_CLAVE');
$base = entorno('BASE_NOMBRE');

if (!preg_match('/^\w{1,64}$/D', $base)) {
    fallar('database-name solo admite letras, números y guion bajo.');
}
if ($usuario === '' || $clave === '' || preg_match('/[\r\n]/', $usuario . $clave)) {
    fallar('database-user y database-password tienen que llevar un valor de una sola línea.');
}
$variables = [];
foreach (['HOST' => ANFITRION, 'PUERTO' => $puerto, 'USUARIO' => $usuario, 'CLAVE' => $clave, 'NOMBRE' => $base] as $cual => $valor) {
    $nombre = entorno("VAR_$cual");
    if ($nombre === '') {
        continue;
    }
    if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/D', $nombre)) {
        fallar('Los inputs database-*-var tienen que ser nombres de variable de entorno válidos.');
    }
    $variables[$nombre] = $valor;
}

$pdo = conectar($puerto, entorno('BASE_RAIZ_CLAVE'), (int) entorno('BASE_ESPERA', '90'));
$cuenta = $pdo->quote($usuario) . "@'%'";
$pdo->exec("CREATE DATABASE IF NOT EXISTS `$base` CHARACTER SET utf8mb4");
$pdo->exec("CREATE USER IF NOT EXISTS $cuenta IDENTIFIED BY " . $pdo->quote($clave));
$pdo->exec("GRANT ALL PRIVILEGES ON *.* TO $cuenta");

$destino = entorno('GITHUB_ENV');
if ($destino !== '') {
    foreach ($variables as $nombre => $valor) {
        file_put_contents($destino, "$nombre=$valor\n", FILE_APPEND);
    }
}
echo 'Base de datos lista: ' . $pdo->getAttribute(PDO::ATTR_SERVER_VERSION) . '. Variables: ' . implode(', ', array_keys($variables)) . ".\n";
