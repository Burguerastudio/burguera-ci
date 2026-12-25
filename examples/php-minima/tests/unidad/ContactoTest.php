<?php

declare(strict_types=1);

namespace Ejemplo\Pruebas\Unidad;

use Ejemplo\Contacto;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

final class ContactoTest extends TestCase
{
    #[TestWith(['persona@example.com', true])]
    #[TestWith([' persona@example.com ', true])]
    #[TestWith(['persona', false])]
    #[TestWith(['', false])]
    public function testCorreoValido(string $correo, bool $esperado): void
    {
        self::assertSame($esperado, Contacto::correoValido($correo));
    }
}
