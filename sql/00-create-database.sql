CREATE DATABASE IF NOT EXISTS law_for_police
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Replace the password before first-time account creation.
-- If the account already exists, CREATE USER IF NOT EXISTS will not change its password.
CREATE USER IF NOT EXISTS 'law_for_police'@'localhost' IDENTIFIED BY 'REPLACE_WITH_LONG_RANDOM_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON law_for_police.* TO 'law_for_police'@'localhost';
FLUSH PRIVILEGES;
