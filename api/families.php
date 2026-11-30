<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

try {
    require_auth();
    $connection = db();

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $result = $connection->query('SELECT name FROM families ORDER BY name ASC');
        json_response(array_column($result->fetch_all(MYSQLI_ASSOC), 'name'));
    }

    require_method('POST');
    $body = request_body();
    $name = trim((string) ($body['name'] ?? ''));

    if ($name === '' || strlen($name) > 50) {
        json_response(['error' => 'Family name must be between 1 and 50 characters.'], 400);
    }

    $statement = $connection->prepare('INSERT INTO families (name) VALUES (?)');
    $statement->bind_param('s', $name);
    $statement->execute();

    json_response(['name' => $name], 201);
} catch (mysqli_sql_exception $error) {
    if ((int) $error->getCode() === 1062) {
        json_response(['error' => 'A family with that name already exists.'], 409);
    }
    handle_server_error($error);
} catch (Throwable $error) {
    handle_server_error($error);
}
