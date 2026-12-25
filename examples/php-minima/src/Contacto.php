<?php

declare(strict_types=1);

namespace Ejemplo;

final class Contacto
{
    public static function correoValido(string $correo): bool
    {
        return filter_var(trim($correo), FILTER_VALIDATE_EMAIL) !== false;
    }
}
