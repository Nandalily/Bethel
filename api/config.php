<?php
declare(strict_types=1);

$localConfig = __DIR__ . '/config.local.php';
if (is_file($localConfig)) {
    require_once $localConfig;
} else {
    $environmentFile = dirname(__DIR__) . '/.env';
    if (is_file($environmentFile)) {
        foreach (file($environmentFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
            $line = trim($line);
            if ($line === '' || str_starts_with($line, '#') || !str_contains($line, '=')) {
                continue;
            }

            [$name, $value] = explode('=', $line, 2);
            $name = trim($name);
            $value = trim($value);
            if (
                strlen($value) >= 2 &&
                (($value[0] === '"' && $value[-1] === '"') ||
                    ($value[0] === "'" && $value[-1] === "'"))
            ) {
                $value = substr($value, 1, -1);
            }

            if ($name !== '' && getenv($name) === false) {
                putenv("$name=$value");
            }
        }
    }
}

final class DatabaseConfigurationException extends RuntimeException
{
}

function db(): mysqli
{
    $host = defined('DB_HOST') ? DB_HOST : getenv('MYSQL_HOST');
    $user = defined('DB_USER') ? DB_USER : getenv('MYSQL_USER');
    $password = defined('DB_PASSWORD') ? DB_PASSWORD : (getenv('MYSQL_PASSWORD') ?: '');
    $database = defined('DB_NAME') ? DB_NAME : getenv('MYSQL_DATABASE');
    $port = defined('DB_PORT') ? (int) DB_PORT : (int) (getenv('MYSQL_PORT') ?: 3306);

    if (!$host || !$user || !$database) {
        throw new DatabaseConfigurationException(
            'MySQL settings are missing. Configure .env or api/config.local.php.'
        );
    }

    if (!extension_loaded('mysqli')) {
        throw new DatabaseConfigurationException(
            'The PHP MySQLi extension is not enabled. Install or enable php-mysql, then restart the API server.'
        );
    }

    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    $connection = new mysqli($host, $user, $password, $database, $port);
    $connection->set_charset('utf8mb4');
    return $connection;
}

function start_app_session(): void
{
    $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    session_set_cookie_params([
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => $secure,
        'path' => '/',
    ]);
    session_start();
}

function json_response(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data);
    exit;
}

function request_body(): array
{
    $raw = file_get_contents('php://input');
    $body = json_decode($raw, true);

    if (json_last_error() !== JSON_ERROR_NONE || !is_array($body)) {
        json_response(['error' => 'Invalid JSON request body.'], 400);
    }

    return $body;
}

function require_method(string $method): void
{
    if ($_SERVER['REQUEST_METHOD'] !== $method) {
        json_response(['error' => 'Method not allowed.'], 405);
    }
}

function require_auth(): int
{
    start_app_session();
    $timeout = 60 * 60;
    if (empty($_SESSION['user_id']) || time() - (int) ($_SESSION['last_activity'] ?? 0) >= $timeout) {
        session_unset();
        session_destroy();
        json_response(['error' => 'Your session expired. Please log in again.'], 401);
    }
    $_SESSION['last_activity'] = time();
    return (int) $_SESSION['user_id'];
}

function bind_values(mysqli_stmt $statement, string $types, array $values): void
{
    $references = [$types];
    foreach ($values as $index => $value) {
        $references[] = &$values[$index];
    }
    call_user_func_array([$statement, 'bind_param'], $references);
}

function handle_server_error(Throwable $error): never
{
    if ($error instanceof DatabaseConfigurationException) {
        json_response(['error' => $error->getMessage()], 503);
    }

    error_log($error->getMessage());
    json_response(['error' => 'The server could not complete the request.'], 500);
}
