<?php

declare(strict_types=1);

namespace Ejemplo;

use InvalidArgumentException;
use PDO;

final class Mensajes
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    public function crearTabla(): void
    {
        $this->pdo->exec('CREATE TABLE mensajes (id INT AUTO_INCREMENT PRIMARY KEY, correo VARCHAR(255) NOT NULL)');
    }

    public function guardar(string $correo): int
    {
        if (!Contacto::correoValido($correo)) {
            throw new InvalidArgumentException('Correo no válido.');
        }
        $this->pdo->prepare('INSERT INTO mensajes (correo) VALUES (?)')->execute([trim($correo)]);

        return (int) $this->pdo->lastInsertId();
    }

    public function total(): int
    {
        return (int) $this->pdo->query('SELECT COUNT(*) FROM mensajes')->fetchColumn();
    }
}
