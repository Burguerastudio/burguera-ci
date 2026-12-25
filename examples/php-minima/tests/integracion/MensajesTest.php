<?php

declare(strict_types=1);

namespace Ejemplo\Pruebas\Integracion;

use Ejemplo\Mensajes;
use InvalidArgumentException;
use PDO;
use PHPUnit\Framework\TestCase;

/** Crea y borra su propia base: el usuario de pruebas necesita permiso para hacerlo. */
final class MensajesTest extends TestCase
{
    private PDO $pdo;
    private string $base;

    protected function setUp(): void
    {
        $host = getenv('EJEMPLO_DB_HOST');
        if ($host === false) {
            self::markTestSkipped('Sin EJEMPLO_DB_HOST no hay base de datos de pruebas.');
        }
        $puerto = getenv('EJEMPLO_DB_PUERTO') ?: '3306';
        $usuario = (string) getenv('EJEMPLO_DB_USUARIO');
        $this->pdo = new PDO("mysql:host=$host;port=$puerto", $usuario, (string) getenv('EJEMPLO_DB_CLAVE'));
        $this->base = 'ejemplo_prueba_' . bin2hex(random_bytes(4));
        $this->pdo->exec("CREATE DATABASE `$this->base` CHARACTER SET utf8mb4");
        $this->pdo->exec("USE `$this->base`");
    }

    protected function tearDown(): void
    {
        if (isset($this->base)) {
            $this->pdo->exec("DROP DATABASE `$this->base`");
        }
    }

    public function testGuardaUnMensaje(): void
    {
        $mensajes = new Mensajes($this->pdo);
        $mensajes->crearTabla();

        self::assertSame(1, $mensajes->guardar('persona@example.com'));
        self::assertSame(1, $mensajes->total());
    }

    public function testUnCorreoMaloNoSeGuarda(): void
    {
        $mensajes = new Mensajes($this->pdo);
        $mensajes->crearTabla();

        try {
            $mensajes->guardar('persona');
            self::fail('Tenía que rechazar el correo.');
        } catch (InvalidArgumentException) {
            self::assertSame(0, $mensajes->total());
        }
    }
}
