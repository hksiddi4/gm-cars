create database vehicles;
use vehicles;
create user 'hussain' identified by 'Hussain92';
grant all privileges on vehicles.* to 'hussain'@'%';

select * from Vehicles limit 10;
select count(*) from Vehicles;

show create table Vehicles;
select * from Vehicles limit 10;

select * from staging_allGM;

SELECT 
    trx.trx_id, 
    trx.trx_state, 
    trx.trx_started, 
    trx.trx_query, 
    pl.id AS process_id, 
    pl.user, 
    pl.host, 
    pl.db, 
    pl.time, 
    pl.state
FROM information_schema.innodb_trx trx
JOIN information_schema.processlist pl ON trx.trx_mysql_thread_id = pl.id;

SELECT v.vin AS VIN, v.modelYear AS Year, v.model AS Model, v.body AS Body, v.trim AS Trim, e.engine_type AS Engine, t.transmission_type AS Trans, d.drivetrain_type AS Drivetrain, c.color_name AS Exterior_Color, v.msrp AS MSRP, IFNULL(GROUP_CONCAT(DISTINCT se.special_desc), '') AS Package_Option, o.country AS Country
FROM Vehicles v
JOIN Colors c ON v.color_id = c.color_id
JOIN Engines e ON v.engine_id = e.engine_id
JOIN Transmissions t ON v.transmission_id = t.transmission_id
JOIN Drivetrains d ON v.drivetrain_id = d.drivetrain_id
JOIN Orders o ON v.order_id = o.order_id
JOIN SpecialEditions se ON v.vehicle_id = se.vehicle_id
WHERE v.modelYear BETWEEN 2022 AND 2024
  AND v.model = 'CAMARO'
  AND v.trim = 'ZL1'
  AND c.color_name LIKE '%BLUE%'
  AND SpecialEditions LIKE '%1LE%'
GROUP BY v.vehicle_id
LIMIT 100;

-- staging_allGM
CREATE TABLE IF NOT EXISTS staging_allGM (
	vin varchar(17) PRIMARY KEY,
    modelYear int,
    model varchar(75),
    body varchar(20),
    trim varchar(25),
    vehicleEngine varchar(75),
    transmission varchar(4),
    drivetrain varchar(3),
    exterior_color varchar(75),
    msrp int,
    dealer varchar(75),
    location varchar(75),
    ordernum varchar(6),
    allJson json
);

-- Engines Table
CREATE TABLE Engines (
    engine_id SERIAL PRIMARY KEY,
    engine_type VARCHAR(48) UNIQUE,
    engine_rpo VARCHAR(3) UNIQUE
);

-- Transmissions Table
CREATE TABLE Transmissions (
    transmission_id SERIAL PRIMARY KEY,
    transmission_type VARCHAR(4) UNIQUE
);

-- Drivetrains Table
CREATE TABLE Drivetrains (
    drivetrain_id SERIAL PRIMARY KEY,
    drivetrain_type VARCHAR(3) UNIQUE
);

-- Colors Table
CREATE TABLE Colors (
    color_id SERIAL PRIMARY KEY,
    color_name VARCHAR(64) UNIQUE,
    rpo_code VARCHAR(3)
);

-- Dealers Table with sitedealer_code
CREATE TABLE Dealers (
    dealer_id SERIAL PRIMARY KEY,
    dealer_name VARCHAR(64),
    location VARCHAR(64),
    sitedealer_code VARCHAR(5),
    UNIQUE KEY idx_dealer_unique (dealer_name, location, sitedealer_code)
);

-- MMC Codes Table
CREATE TABLE MMC_Codes (
    mmc_code_id SERIAL PRIMARY KEY,
    mmc_code VARCHAR(7) UNIQUE
);

-- Orders Table
CREATE TABLE Orders (
    order_id SERIAL PRIMARY KEY,
    order_number VARCHAR(6) UNIQUE,
    creation_date DATE,
    mmc_code_id INTEGER REFERENCES MMC_Codes(mmc_code_id),
    sell_source VARCHAR(2),
    country VARCHAR(8)
);

-- Vehicles Table
CREATE TABLE Vehicles (
    vehicle_id SERIAL PRIMARY KEY,
    vin VARCHAR(17) UNIQUE,
    modelYear INTEGER,
    model VARCHAR(32),
    body VARCHAR(16),
    trim VARCHAR(32),
    engine_id INTEGER REFERENCES Engines(engine_id),
    transmission_id INTEGER REFERENCES Transmissions(transmission_id),
    drivetrain_id INTEGER REFERENCES Drivetrains(drivetrain_id),
    color_id INTEGER REFERENCES Colors(color_id),
    msrp INTEGER,
    dealer_id INTEGER REFERENCES Dealers(dealer_id),
    order_id INTEGER REFERENCES Orders(order_id)
);

-- Options Table
CREATE TABLE Options (
    option_id SERIAL PRIMARY KEY,
    vehicle_id INTEGER REFERENCES Vehicles(vehicle_id),
    option_code CHAR(3),
    UNIQUE (vehicle_id, option_code)
);

CREATE TABLE `Options_New` (
  `vehicle_id` BIGINT UNSIGNED NOT NULL,
  `option_code` CHAR(3) NOT NULL,
  PRIMARY KEY (`vehicle_id`, `option_code`),
  KEY `idx_option_lookup` (`option_code`, `vehicle_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Special Editions Table
CREATE TABLE SpecialEditions (
	special_id SERIAL PRIMARY KEY,
    vehicle_id INTEGER REFERENCES Vehicles(vehicle_id),
    special_desc VARCHAR(64)
);

-- INSERT DATA INTO TABLES ------------------------------------------------------------------------------------------------------------------

-- Insert Engine Types
INSERT INTO Engines (engine_type)
SELECT DISTINCT vehicleEngine
FROM staging_allGM
WHERE vehicleEngine NOT IN (SELECT engine_type FROM Engines);
SELECT * FROM Engines;

-- Insert Transmission Types
INSERT INTO Transmissions (transmission_type)
SELECT DISTINCT Transmission FROM staging_allGM
WHERE Transmission NOT IN (SELECT transmission_type FROM Transmissions);
SELECT * FROM Transmissions;

-- Insert Drivetrain Types
INSERT INTO Drivetrains (drivetrain_type)
SELECT DISTINCT Drivetrain FROM staging_allGM
WHERE drivetrain NOT IN (SELECT drivetrain_type FROM Drivetrains);
SELECT * FROM Drivetrains;

-- Insert Colors
INSERT INTO Colors (color_name)
SELECT DISTINCT exterior_color FROM staging_allGM
WHERE exterior_color NOT IN (SELECT color_name FROM Colors);
SELECT * FROM Colors;

-- Insert Dealers
INSERT IGNORE INTO Dealers (dealer_name, location, sitedealer_code)
SELECT DISTINCT 
    dealer, 
    location, 
    JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.sitedealer_code')) AS sitedealer_code
FROM staging_allGM;
SELECT * FROM Dealers;

-- Insert MMC Codes
INSERT IGNORE INTO MMC_Codes (mmc_code)
SELECT DISTINCT REPLACE(JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.mmc_code')), ' ', '') AS mmc_code 
FROM staging_allGM
WHERE REPLACE(JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.mmc_code')), ' ', '') NOT IN (SELECT mmc_code FROM MMC_Codes);
SELECT * FROM MMC_Codes;

-- Insert Orders
INSERT IGNORE INTO Orders (order_number, creation_date, mmc_code_id, sell_source, country)
SELECT 
    ordernum, 
    CASE
        WHEN JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.creation_date')) = 'N/A' THEN NULL
        ELSE STR_TO_DATE(JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.creation_date')), '%m/%d/%Y')
    END AS creation_date,
    (SELECT mmc_code_id 
     FROM MMC_Codes 
     WHERE mmc_code = JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.mmc_code'))) AS mmc_code_id,
    JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.sell_source')) AS sell_source,
    CASE
        WHEN JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.sell_source')) = 'N/A' THEN 'MEXICO'
        WHEN JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.sell_source')) = '14' THEN 'CANADA'
        ELSE 'USA'
    END AS country
FROM staging_allGM
WHERE ordernum IS NOT NULL AND ordernum != '' AND ordernum NOT IN (SELECT order_number FROM Orders);
SELECT * FROM Orders where order_number = 'DRVJDK';
DELETE FROM Orders where order_number = 'DXVGC5';

-- Insert Vehicles
INSERT IGNORE INTO Vehicles (vin, modelYear, model, body, trim, engine_id, transmission_id, drivetrain_id, color_id, msrp, dealer_id, order_id)
SELECT vin, modelYear, model, body, trim,
    (SELECT engine_id FROM Engines WHERE engine_type = vehicleEngine) AS engine_id,
    (SELECT transmission_id FROM Transmissions WHERE transmission_type = transmission) AS transmission_id,
    (SELECT drivetrain_id FROM Drivetrains WHERE drivetrain_type = drivetrain) AS drivetrain_id,
    (SELECT color_id FROM Colors WHERE color_name = exterior_color) AS color_id,
    msrp,
    (SELECT dealer_id FROM Dealers WHERE dealer_name = dealer AND location = location AND sitedealer_code = JSON_UNQUOTE(JSON_EXTRACT(allJson, '$.sitedealer_code')) LIMIT 1) AS dealer_id,
    (SELECT order_id FROM Orders WHERE order_number = ordernum) AS order_id
FROM staging_allGM
WHERE vin NOT IN (SELECT vin FROM Vehicles);
Select * from Vehicles;

-- Insert Options with error handling
SET GLOBAL innodb_buffer_pool_size = 10 * 1024 * 1024 * 1024;  -- 10GB in bytes
INSERT IGNORE INTO Options (vehicle_id, option_code)
SELECT 
    v.vehicle_id,
    opt.option_value
FROM staging_allGM s
CROSS JOIN JSON_TABLE(
    JSON_EXTRACT(s.allJson, '$.Options'),
    '$[*]' COLUMNS(option_value VARCHAR(50) PATH '$')
) AS opt
JOIN Vehicles v ON v.vin = s.vin
WHERE (v.vehicle_id, opt.option_value) NOT IN (SELECT vehicle_id, option_code FROM Options);
select * from options where vehicle_id = 1;

-- Insert SpecialEditions
INSERT IGNORE INTO SpecialEditions (vehicle_id, special_desc)
SELECT v.vehicle_id, special_desc
FROM Vehicles v
JOIN Options opt ON v.vehicle_id = opt.vehicle_id
CROSS JOIN (
    SELECT 'A1X' AS rpo_code, '1LE' AS special_desc
    UNION ALL SELECT 'A1Y', '1LE'
    UNION ALL SELECT 'Z4B', 'Collectors Edition'
    UNION ALL SELECT 'X56', 'Garage 56 Special Edition'
    UNION ALL SELECT 'Z51', 'Z51 Performance Package'
    UNION ALL SELECT 'ZCR', 'IMSA GTLM Championship C8.R Edition'
    UNION ALL SELECT 'Y70', '70th Anniversary Edition'
    UNION ALL SELECT 'Z07', 'Z07 Performance Package'
    UNION ALL SELECT 'ZLE', 'Watkins Glen IMSA Edition'
    UNION ALL SELECT 'ZLD', 'Sebring IMSA Edition'
    UNION ALL SELECT 'ZLG', 'Road Atlanta IMSA Edition'
    UNION ALL SELECT 'ZLK', 'Arrival Edition'
    UNION ALL SELECT 'ZLJ', 'Impact Edition'
    UNION ALL SELECT 'ZLR', 'Elevation Edition'
    UNION ALL SELECT 'ABQ', '120th Anniversary Edition'
    UNION ALL SELECT 'OAR', 'Pre-Production Vehicle'
    UNION ALL SELECT 'R7V', 'Show Vehicle'
    UNION ALL SELECT 'PEH', 'Hertz / Hendrick Motorsports Edition'
    UNION ALL SELECT 'ZLT', '20th Anniversary of V-Series Special Edition'
    UNION ALL SELECT 'ZLV', '20th Anniversary of V-Series Special Edition'
    UNION ALL SELECT 'ZTK', 'ZTK Track Performance Package'
    UNION ALL SELECT 'Z6X', 'Extreme Off-Road Package'
    UNION ALL SELECT 'WFP', 'Omega Edition'
    UNION ALL SELECT 'WFP', 'Carbon Fiber Edition'
	UNION ALL SELECT 'ZRA', 'Quail Silver Limited Edition'
	UNION ALL SELECT 'USA', 'Stars & Steel Limited Edition'
	UNION ALL SELECT 'V8V', 'Precision Package'
	UNION ALL SELECT 'PCK', 'Deep Ocean Appearance Package'
    UNION ALL SELECT 'Z25', 'Grand Sport Launch Edition'
    UNION ALL SELECT 'FEB', 'Z52 Sport Performance Package'
    UNION ALL SELECT 'FEY', 'Z52 Track Performance Package'
    UNION ALL SELECT 'WOX', 'Curated by Cadillac'
    UNION ALL SELECT 'WOY', 'F1® Collector Series'
) AS special_map ON opt.option_code = special_map.rpo_code
WHERE NOT EXISTS (
    SELECT 1
    FROM SpecialEditions se 
    WHERE se.vehicle_id = v.vehicle_id 
    AND se.special_desc = special_map.special_desc
)
AND (special_map.rpo_code != 'PCK' OR (v.model = 'CT5' AND v.modelYear = 2026 AND v.trim = 'V-SERIES BLACKWING' AND v.color_id = (SELECT color_id FROM Colors WHERE color_name = 'DEEP OCEAN TINTCOAT' LIMIT 1)))
AND (special_map.special_desc != 'Omega Edition' OR (v.modelYear = 2024 AND v.model = 'HUMMER EV SUV' AND v.trim = '3X' AND v.color_id = (SELECT color_id FROM Colors WHERE color_name = 'NEPTUNE BLUE MATTE' LIMIT 1)))
AND (special_map.special_desc != 'Carbon Fiber Edition' OR (v.modelYear = 2026 AND v.model IN ('HUMMER EV SUV', 'HUMMER EV PICKUP') AND v.trim = '3X' AND v.color_id = (SELECT color_id FROM Colors WHERE color_name = 'MAGNUS GRAY MATTE' LIMIT 1)))
AND (special_map.rpo_code != 'WOX' OR v.model IN ('CT5', 'ESCALADE IQ'))
AND (special_map.rpo_code != 'WOY' OR (v.model = 'CT5' AND v.trim = 'V-SERIES BLACKWING'))
AND (
    special_map.rpo_code NOT IN ('WOX', 'V8V')
    OR NOT (
        v.model <=> 'CT5'
        AND v.trim <=> 'V-SERIES BLACKWING'
        AND EXISTS (
            SELECT 1
            FROM Options opt_woy
            WHERE opt_woy.vehicle_id = v.vehicle_id
              AND opt_woy.option_code = 'WOY'
        )
    )
);
drop table SpecialEditions;

-- Add ZLZ dual-meaning special edition logic
INSERT IGNORE INTO SpecialEditions (vehicle_id, special_desc)
SELECT 
    v.vehicle_id,
    CASE
        WHEN v.model = 'CT4' AND opt.option_code = 'ZLZ' THEN 'Petit Pataud Special Edition'
        WHEN v.model = 'CT5' AND opt.option_code = 'ZLZ' THEN 'Le Monstre Special Edition'
    END AS special_desc
FROM Vehicles v
JOIN Options opt ON v.vehicle_id = opt.vehicle_id
WHERE opt.option_code = 'ZLZ'
  AND v.model IN ('CT4','CT5')
  AND NOT EXISTS (
        SELECT 1
        FROM SpecialEditions se
        WHERE se.vehicle_id = v.vehicle_id
          AND se.special_desc = 
                CASE
                    WHEN v.model = 'CT4' THEN 'Petit Pataud Special Edition'
                    ELSE 'Le Monstre Special Edition'
                END
    );
    
-- Add 2026 Indianapolis 500 Festival Vehicles
INSERT INTO SpecialEditions (vehicle_id, special_desc)
SELECT vehicle_id, '2026 Indianapolis 500 Festival Vehicle'
FROM Vehicles v
WHERE vin IN ('1G1YM3D4XT5500561', '1G1YM3D4XT5500558', '1G1YM3D48T5500591', '1G1YM3D48T5500574', '1G1YM3D48T5500560', '1G1YM3D48T5500557', '1G1YM3D47T5500548', '1G1YM3D46T5500590', '1G1YM3D44T5500555', '1G1YM3D41T5500562', '1G1YM3D40T5500584', '1G1YM3D40T5500567', '1G1YM3D40T5500553')
  AND NOT EXISTS (
      SELECT 1 
      FROM SpecialEditions se 
      WHERE se.vehicle_id = v.vehicle_id 
        AND se.special_desc = '2026 Indianapolis 500 Festival Vehicle'
  );

select * from SpecialEditions;

-- Preview and remove misattributed Deep Ocean Appearance Package rows (e.g., 2024 CT5 where PCK = Premium Package, or vehicles without PCK)
SELECT
    v.modelYear,
    v.model,
    v.trim,
    c.color_name,
    EXISTS (
        SELECT 1
        FROM Options opt
        WHERE opt.vehicle_id = v.vehicle_id
          AND opt.option_code = 'PCK'
    ) AS has_pck,
    COUNT(*) AS vehicle_count
FROM SpecialEditions se
JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
LEFT JOIN Colors c ON v.color_id = c.color_id
WHERE se.special_desc = 'Deep Ocean Appearance Package'
  AND NOT (
      v.model <=> 'CT5'
      AND v.modelYear <=> 2026
      AND v.trim <=> 'V-SERIES BLACKWING'
      AND c.color_name <=> 'DEEP OCEAN TINTCOAT'
      AND EXISTS (
          SELECT 1
          FROM Options opt
          WHERE opt.vehicle_id = v.vehicle_id
            AND opt.option_code = 'PCK'
      )
  )
GROUP BY v.modelYear, v.model, v.trim, c.color_name, has_pck
ORDER BY v.modelYear, v.model, v.trim, c.color_name;

DELETE se
FROM SpecialEditions se
JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
LEFT JOIN Colors c ON v.color_id = c.color_id
WHERE se.special_desc = 'Deep Ocean Appearance Package'
  AND NOT (
      v.model <=> 'CT5'
      AND v.modelYear <=> 2026
      AND v.trim <=> 'V-SERIES BLACKWING'
      AND c.color_name <=> 'DEEP OCEAN TINTCOAT'
      AND EXISTS (
          SELECT 1
          FROM Options opt
          WHERE opt.vehicle_id = v.vehicle_id
            AND opt.option_code = 'PCK'
      )
  );

-- Preview and remove Curated by Cadillac / Precision Package rows from CT5-V Blackwing F1 Collector Series (WOY) builds
SELECT
    v.modelYear,
    v.model,
    v.trim,
    se.special_desc,
    COUNT(*) AS vehicle_count
FROM SpecialEditions se
JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
WHERE se.special_desc IN ('Curated by Cadillac', 'Precision Package')
  AND v.model <=> 'CT5'
  AND v.trim <=> 'V-SERIES BLACKWING'
  AND EXISTS (
      SELECT 1
      FROM Options opt_woy
      WHERE opt_woy.vehicle_id = v.vehicle_id
        AND opt_woy.option_code = 'WOY'
  )
GROUP BY v.modelYear, v.model, v.trim, se.special_desc
ORDER BY v.modelYear, v.model, v.trim, se.special_desc;

DELETE se
FROM SpecialEditions se
JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
JOIN Options opt_woy ON opt_woy.vehicle_id = v.vehicle_id AND opt_woy.option_code = 'WOY'
WHERE v.model <=> 'CT5'
  AND v.trim <=> 'V-SERIES BLACKWING'
  AND se.special_desc IN ('Curated by Cadillac', 'Precision Package');

WITH OrderedEditions AS (
    SELECT se.vehicle_id, ROW_NUMBER() OVER (ORDER BY SUBSTRING(v.vin, -6)) AS row_num
    FROM SpecialEditions se
    JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
    WHERE v.color_id = 1
      AND se.special_desc LIKE '%Collectors Edition%'
)
UPDATE SpecialEditions se
JOIN OrderedEditions oe ON se.vehicle_id = oe.vehicle_id
SET se.special_desc = CONCAT('Collectors Edition #', LPAD(oe.row_num, 3, '0'));

WITH OrderedEditions AS (
    SELECT se.vehicle_id, ROW_NUMBER() OVER (ORDER BY SUBSTRING(v.vin, -6)) AS row_num
    FROM SpecialEditions se
    JOIN Vehicles v ON se.vehicle_id = v.vehicle_id
    WHERE v.color_id = 17
      AND se.special_desc LIKE '%Garage 56 Special Edition%'
)
UPDATE SpecialEditions se
JOIN OrderedEditions oe ON se.vehicle_id = oe.vehicle_id
SET se.special_desc = CONCAT('Garage 56 Special Edition #', LPAD(oe.row_num, 2, '0'));

-- Update Stats for new colors (after doing all new inserts)
UPDATE Colors SET rpo_code = 'G4Z' WHERE color_name = 'ROSWELL GREEN METALLIC';
UPDATE Colors SET rpo_code = 'GD0' WHERE color_name = 'ACCELERATE YELLOW METALLIC';
UPDATE Colors SET rpo_code = 'GC5' WHERE color_name = 'AMPLIFY ORANGE TINTCOAT';
UPDATE Colors SET rpo_code = 'G8G' WHERE color_name = 'ARCTIC WHITE';
UPDATE Colors SET rpo_code = 'GXD' WHERE color_name = 'ARGENT SILVER METALLIC';
UPDATE Colors SET rpo_code = 'GLK' WHERE color_name = 'BLACK DIAMOND TRICOAT';
UPDATE Colors SET rpo_code = 'GBA' WHERE color_name = 'BLACK RAVEN';
UPDATE Colors SET rpo_code = 'GBA' WHERE color_name = 'BLACK';
UPDATE Colors SET rpo_code = 'GAN' WHERE color_name = 'BLADE SILVER METALLIC';
UPDATE Colors SET rpo_code = 'GCF' WHERE color_name = 'BLAZE ORANGE METALLIC';
UPDATE Colors SET rpo_code = 'GVR' WHERE color_name = 'CACTI GREEN';
UPDATE Colors SET rpo_code = 'G48' WHERE color_name = 'CAFFEINE METALLIC';
UPDATE Colors SET rpo_code = 'GAR' WHERE color_name = 'CARBON FLASH METALLIC';
UPDATE Colors SET rpo_code = 'G9F' WHERE color_name = 'CERAMIC MATRIX GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GJV' WHERE color_name = 'COASTAL BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GBK' WHERE color_name = 'COMPETITION YELLOW TINTCOAT';
UPDATE Colors SET rpo_code = 'G16' WHERE color_name = 'CRUSH';
UPDATE Colors SET rpo_code = 'G1W' WHERE color_name = 'CRYSTAL WHITE TRICOAT';
UPDATE Colors SET rpo_code = 'GCP' WHERE color_name = 'CYBER YELLOW METALLIC';
UPDATE Colors SET rpo_code = 'G7W' WHERE color_name = 'DARK EMERALD FROST';
UPDATE Colors SET rpo_code = 'GLU' WHERE color_name = 'DARK MOON METALLIC';
UPDATE Colors SET rpo_code = 'GAI' WHERE color_name = 'DEEP SPACE METALLIC';
UPDATE Colors SET rpo_code = 'GMO' WHERE color_name = 'ELECTRIC BLUE';
UPDATE Colors SET rpo_code = 'GS7' WHERE color_name = 'ELKHART LAKE BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GJ0' WHERE color_name = 'EVERGREEN METALLIC';
UPDATE Colors SET rpo_code = 'GLR' WHERE color_name = 'GARNET METALLIC';
UPDATE Colors SET rpo_code = 'G7E' WHERE color_name = 'GARNET RED TINTCOAT';
UPDATE Colors SET rpo_code = 'GA7' WHERE color_name = 'HYPERSONIC GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GXL' WHERE color_name = 'HYSTERIA PURPLE METALLIC';
UPDATE Colors SET rpo_code = 'GSK' WHERE color_name = 'INFRARED TINTCOAT';
UPDATE Colors SET rpo_code = 'G1E' WHERE color_name = 'LONG BEACH RED METALLIC TINTCOAT';
UPDATE Colors SET rpo_code = 'GCI' WHERE color_name = 'MANHATTAN NOIR METALLIC';
UPDATE Colors SET rpo_code = 'GNW' WHERE color_name = 'MAVERICK NOIR FROST';
UPDATE Colors SET rpo_code = 'GKA' WHERE color_name = 'MERCURY SILVER METALLIC';
UPDATE Colors SET rpo_code = 'GXF' WHERE color_name = 'MIDNIGHT SKY METALLIC';
UPDATE Colors SET rpo_code = 'GXU' WHERE color_name = 'MIDNIGHT STEEL METALLIC';
UPDATE Colors SET rpo_code = 'GCP' WHERE color_name = 'NITRO YELLOW METALLIC';
UPDATE Colors SET rpo_code = 'GNW' WHERE color_name = 'PANTHER BLACK MATTE';
UPDATE Colors SET rpo_code = 'GLK' WHERE color_name = 'PANTHER BLACK METALLIC TINTCOAT';
UPDATE Colors SET rpo_code = 'GNT' WHERE color_name = 'RADIANT RED TINTCOAT';
UPDATE Colors SET rpo_code = 'GAN' WHERE color_name = 'RADIANT SILVER METALLIC';
UPDATE Colors SET rpo_code = 'GJ0' WHERE color_name = 'RALLY GREEN METALLIC';
UPDATE Colors SET rpo_code = 'GMO' WHERE color_name = 'RAPID BLUE';
UPDATE Colors SET rpo_code = 'GPJ' WHERE color_name = 'RED HORIZON TINTCOAT';
UPDATE Colors SET rpo_code = 'G7C' WHERE color_name = 'RED HOT';
UPDATE Colors SET rpo_code = 'GPH' WHERE color_name = 'RED MIST METALLIC TINTCOAT';
UPDATE Colors SET rpo_code = 'G7E' WHERE color_name = 'RED OBSESSION TINTCOAT';
UPDATE Colors SET rpo_code = 'GRW' WHERE color_name = 'RIFT METALLIC';
UPDATE Colors SET rpo_code = 'GJV' WHERE color_name = 'RIPTIDE BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GKK' WHERE color_name = 'RIVERSIDE BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GLL' WHERE color_name = 'ROYAL SPICE METALLIC';
UPDATE Colors SET rpo_code = 'G9K' WHERE color_name = 'SATIN STEEL GRAY METALLIC';
UPDATE Colors SET rpo_code = 'G9K' WHERE color_name = 'SATIN STEEL METALLIC';
UPDATE Colors SET rpo_code = 'GXA' WHERE color_name = 'SEA WOLF GRAY TRICOAT';
UPDATE Colors SET rpo_code = 'G26' WHERE color_name = 'SEBRING ORANGE TINTCOAT';
UPDATE Colors SET rpo_code = 'GJI' WHERE color_name = 'SHADOW GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GJI' WHERE color_name = 'SHADOW METALLIC';
UPDATE Colors SET rpo_code = 'GXD' WHERE color_name = 'SHARKSKIN METALLIC';
UPDATE Colors SET rpo_code = 'GKO' WHERE color_name = 'SHOCK';
UPDATE Colors SET rpo_code = 'GSJ' WHERE color_name = 'SILVER FLARE METALLIC';
UPDATE Colors SET rpo_code = 'GB8' WHERE color_name = 'STELLAR BLACK METALLIC';
UPDATE Colors SET rpo_code = 'GAZ' WHERE color_name = 'SUMMIT WHITE';
UPDATE Colors SET rpo_code = 'GKZ' WHERE color_name = 'TORCH RED';
UPDATE Colors SET rpo_code = 'GBW' WHERE color_name = 'TYPHOON METALLIC';
UPDATE Colors SET rpo_code = 'G7C' WHERE color_name = 'VELOCITY RED';
UPDATE Colors SET rpo_code = 'GCF' WHERE color_name = 'VIVID ORANGE METALLIC';
UPDATE Colors SET rpo_code = 'GKK' WHERE color_name = 'WAVE METALLIC';
UPDATE Colors SET rpo_code = 'G1W' WHERE color_name = 'WHITE PEARL METALLIC TRICOAT';
UPDATE Colors SET rpo_code = 'GSK' WHERE color_name = 'WILD CHERRY TINTCOAT';
UPDATE Colors SET rpo_code = 'GUI' WHERE color_name = 'ZEUS BRONZE METALLIC';
UPDATE Colors SET rpo_code = 'GTR' WHERE color_name = 'ADMIRAL BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GC6' WHERE color_name = 'CORVETTE RACING YELLOW TINTCOAT';
UPDATE Colors SET rpo_code = 'GB8' WHERE color_name = 'MOSAIC BLACK METALLIC';
UPDATE Colors SET rpo_code = 'GAN' WHERE color_name = 'SILVER ICE METALLIC';
UPDATE Colors SET rpo_code = 'G7Q' WHERE color_name = 'WATKINS GLEN GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GAZ' WHERE color_name = 'INTERSTELLAR WHITE';
UPDATE Colors SET rpo_code = 'GBA' WHERE color_name = 'VOID BLACK';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'METEORITE METALLIC';
UPDATE Colors SET rpo_code = 'GXN' WHERE color_name = 'DEEP AURORA METALLIC';
UPDATE Colors SET rpo_code = 'GC5' WHERE color_name = 'AFTERBURNER TINTCOAT';
UPDATE Colors SET rpo_code = 'G7X' WHERE color_name = 'TIDE METALLIC';
UPDATE Colors SET rpo_code = 'GKK' WHERE color_name = 'SUPERNOVA METALLIC';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'METEORITE METALLIC';
UPDATE Colors SET rpo_code = 'GC5' WHERE color_name = 'AFTERBURNER TINTCOAT';
UPDATE Colors SET rpo_code = 'G7X' WHERE color_name = 'TIDE METALLIC';
UPDATE Colors SET rpo_code = 'GKK' WHERE color_name = 'SUPERNOVA METALLIC';
UPDATE Colors SET rpo_code = 'GXN' WHERE color_name = 'DEEP AURORA METALLIC';
UPDATE Colors SET rpo_code = 'G7W' WHERE color_name = 'MOONSHOT GREEN MATTE';
UPDATE Colors SET rpo_code = 'GLG' WHERE color_name = 'NEPTUNE BLUE MATTE';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'SLATE GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GLG' WHERE color_name = 'ZEPHYR BLUE MATTE METALLIC';
UPDATE Colors SET rpo_code = 'GAI' WHERE color_name = 'BLUE SMOKE METALLIC';
UPDATE Colors SET rpo_code = 'GAG' WHERE color_name = 'HABANERO ORANGE';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'THUNDERSTORM GRAY';
UPDATE Colors SET rpo_code = 'GBA' WHERE color_name = 'ONYX BLACK';
UPDATE Colors SET rpo_code = 'GAI' WHERE color_name = 'DEEP OCEAN METALLIC';
UPDATE Colors SET rpo_code = 'GAB' WHERE color_name = 'DARK EMBER TINTCOAT';
UPDATE Colors SET rpo_code = 'GLG' WHERE color_name = 'MOONLIGHT MATTE';
UPDATE Colors SET rpo_code = 'GSJ' WHERE color_name = 'FLARE METALLIC';
UPDATE Colors SET rpo_code = 'GAB' WHERE color_name = 'BLACK CHERRY TINTCOAT';
UPDATE Colors SET rpo_code = 'GLG' WHERE color_name = 'MIDNIGHT STEEL FROST';
UPDATE Colors SET rpo_code = 'GNW' WHERE color_name = 'MIDNIGHT STONE FROST';
UPDATE Colors SET rpo_code = 'G42' WHERE color_name = 'SANDSTONE';
UPDATE Colors SET rpo_code = 'G4J' WHERE color_name = 'VIBRANT WHITE TRICOAT';
UPDATE Colors SET rpo_code = 'GAG' WHERE color_name = 'MONARCH ORANGE';
UPDATE Colors SET rpo_code = 'GBL' WHERE color_name = 'MAGNUS METAL FROST';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'LUNA METALLIC';
UPDATE Colors SET rpo_code = 'GNR' WHERE color_name = 'ADOBE FROST';
UPDATE Colors SET rpo_code = 'GAI' WHERE color_name = 'GRAPHITE BLUE METALLIC';
UPDATE Colors SET rpo_code = 'GAG' WHERE color_name = 'SOLAR ORANGE';
UPDATE Colors SET rpo_code = 'GBW' WHERE color_name = 'TYPHOON METALLIC';
UPDATE Colors SET rpo_code = 'GAE' WHERE color_name = 'DRIFT METALLIC';
UPDATE Colors SET rpo_code = 'GBL' WHERE color_name = 'MAGNUS METAL FROST';
UPDATE Colors SET rpo_code = 'G4Z' WHERE color_name = 'ROSWELL GREEN METALLIC';
UPDATE Colors SET rpo_code = 'GMU' WHERE color_name = 'BRONZE DUNE METALLIC';
UPDATE Colors SET rpo_code = 'G6M' WHERE color_name = 'GALACTIC GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GBD' WHERE color_name = 'AEGEAN STONE';
UPDATE Colors SET rpo_code = 'GXP' WHERE color_name = 'DEEP SEA METALLIC';
UPDATE Colors SET rpo_code = 'G5D' WHERE color_name = 'LATTE METALLIC';
UPDATE Colors SET rpo_code = 'GRF' WHERE color_name = 'BLADE SILVER MATTE';
UPDATE Colors SET rpo_code = 'G8T' WHERE color_name = 'LIQUID STEEL TRICOAT';
UPDATE Colors SET rpo_code = 'G8L' WHERE color_name = 'KINGFISHER METALLIC';
UPDATE Colors SET rpo_code = 'GOG' WHERE color_name = 'EMERALD ISLE METALLIC';
UPDATE Colors SET rpo_code = 'G9E' WHERE color_name = 'MOSS METALLIC';
UPDATE Colors SET rpo_code = 'GXA' WHERE color_name = 'SEA WOLF TRICOAT';
UPDATE Colors SET rpo_code = 'GLN' WHERE color_name = 'CAROLINA BLUE';
UPDATE Colors SET rpo_code = 'GNW' WHERE color_name = 'MAVERICK NOIR';
UPDATE Colors SET rpo_code = 'GNO' WHERE color_name = 'BARBED WIRE METALLIC';
UPDATE Colors SET rpo_code = 'G9T' WHERE color_name = 'SIKU TRICOAT';
UPDATE Colors SET rpo_code = 'GLD' WHERE color_name = 'ARC BLUE METALLIC';
UPDATE Colors SET rpo_code = 'G9N' WHERE color_name = 'FITZ GRAY TRICOAT';
UPDATE Colors SET rpo_code = 'GHX' WHERE color_name = 'VERMILLION METALLIC';
UPDATE Colors SET rpo_code = 'GXE' WHERE color_name = 'LAGOON';
UPDATE Colors SET rpo_code = 'GMF' WHERE color_name = 'MAUI METALLIC';
UPDATE Colors SET rpo_code = 'G9M' WHERE color_name = 'CASPIA TRICOAT';
UPDATE Colors SET rpo_code = 'GGA' WHERE color_name = 'DEEP AMETHYST METALLIC';
UPDATE Colors SET rpo_code = 'GHG' WHERE color_name = 'CARNELIAN METALLIC';
UPDATE Colors SET rpo_code = 'G8X' WHERE color_name = 'BOYSENBERRY METALLIC';
UPDATE Colors SET rpo_code = 'GEC' WHERE color_name = 'PITCH GRAY METALLIC';
UPDATE Colors SET rpo_code = 'GBL' WHERE color_name = 'MAGNUS GRAY MATTE METALLIC';
UPDATE Colors SET rpo_code = 'G4J' WHERE color_name = 'POLAR WHITE TRICOAT';
UPDATE Colors SET rpo_code = 'G42' WHERE color_name = 'WHITE SANDS';
UPDATE Colors SET rpo_code = 'G42' WHERE color_name = 'COASTAL DUNE';
UPDATE Colors SET rpo_code = 'GBL' WHERE color_name = 'MAGNUS GRAY MATTE';
UPDATE Colors SET rpo_code = 'GXT' WHERE color_name = 'ELECTRIC GREEN METALLIC';
UPDATE Colors SET color_name = 'OAKMOTH', rpo_code = 'G9S' WHERE color_name = '0AKMOTH';
UPDATE Colors SET rpo_code = 'G9S' WHERE color_name = 'OAKMOTH';
UPDATE Colors SET rpo_code = 'GVR' WHERE color_name = 'CACTI';
UPDATE Colors SET rpo_code = 'G8V' WHERE color_name = 'KOMODO METALLIC';

UPDATE Colors SET rpo_code = 'G' WHERE color_name = '';
SELECT * FROM Colors;

INSERT INTO Colors (color_name, rpo_code) VALUES ('PLUTO', 'N/A');
SELECT * FROM Colors where color_name = 'PLUTO';
SELECT * FROM Vehicles where vin = '1G6D35R69TA710030';
UPDATE Vehicles SET color_id = 186 where vin = '1G6D35R69TA710030';

-- Curated by Cadillac vehicle color updates
INSERT INTO Colors (color_name, rpo_code) VALUES ('KOMODO METALLIC', 'G8V')
ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G8V');

UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'KOMODO METALLIC' LIMIT 1) WHERE vin = '1G6D25R66TA760032';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'CARNELIAN METALLIC' LIMIT 1) WHERE vin = '1G6D25R68TA760050';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'DARK MOON METALLIC' LIMIT 1) WHERE vin = '1G6D35R60TA710031';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'DARK MOON METALLIC' LIMIT 1) WHERE vin = '1G6D25R61TA760035';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'MOSS METALLIC' LIMIT 1) WHERE vin = '1G6D25R6XTA760034';

INSERT INTO Colors (color_name, rpo_code) VALUES ('CAYMAN', 'N/A')
ON DUPLICATE KEY UPDATE color_name = color_name;

UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'CAYMAN' LIMIT 1) WHERE vin = '1G6D25R68TA760033';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'MANHATTAN NOIR METALLIC' LIMIT 1) WHERE vin = '1G6D25R65TA760037';

-- CELESTIQ exterior colors and VIN updates
INSERT INTO Colors (color_name, rpo_code) VALUES ('CYBER YELLOW METALLIC', 'GCP') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GCP');
INSERT INTO Colors (color_name, rpo_code) VALUES ('MANHATTAN METALLIC', 'GCI') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GCI');
INSERT INTO Colors (color_name, rpo_code) VALUES ('INFRARED TINTCOAT', 'GSK') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GSK');
INSERT INTO Colors (color_name, rpo_code) VALUES ('CRYSTAL WHITE TRICOAT', 'G1W') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G1W');
INSERT INTO Colors (color_name, rpo_code) VALUES ('ARC BLUE METALLIC', 'GLD') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GLD');
INSERT INTO Colors (color_name, rpo_code) VALUES ('CASPIA TRICOAT', 'G9M') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G9M');
INSERT INTO Colors (color_name, rpo_code) VALUES ('KINGFISHER METALLIC', 'G8L') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G8L');
INSERT INTO Colors (color_name, rpo_code) VALUES ('SIKU TRICOAT', 'G9T') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G9T');
INSERT INTO Colors (color_name, rpo_code) VALUES ('GALACTIC GRAY METALLIC', 'G6M') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G6M');
INSERT INTO Colors (color_name, rpo_code) VALUES ('RIFT METALLIC', 'GRW') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GRW');
INSERT INTO Colors (color_name, rpo_code) VALUES ('LIQUID STEEL TRICOAT', 'G8T') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G8T');
INSERT INTO Colors (color_name, rpo_code) VALUES ('MAHOGANY METALLIC', 'G48') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G48');
INSERT INTO Colors (color_name, rpo_code) VALUES ('DARK MOCHA METALLIC', 'GS6') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GS6');
INSERT INTO Colors (color_name, rpo_code) VALUES ('EMERALD LAKE METALLIC', 'G6I') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G6I');
INSERT INTO Colors (color_name, rpo_code) VALUES ('ELECTRIC GREEN METALLIC', 'GXT') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GXT');
INSERT INTO Colors (color_name, rpo_code) VALUES ('OAKMOTH', 'G9S') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G9S');
INSERT INTO Colors (color_name, rpo_code) VALUES ('CACTI', 'GVR') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'GVR');
INSERT INTO Colors (color_name, rpo_code) VALUES ('KOMODO METALLIC', 'G8V') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G8V');

INSERT INTO Colors (color_name, rpo_code) VALUES ('STARGAZING METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('AUTUMN METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('ASPEN METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('ROSEWOOD METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('ZENITH METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('HYDRANGEA METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('SHIBORI METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('BELMONT METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('JINX TRICOAT', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');

UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'STARGAZING METALLIC' LIMIT 1) WHERE vin = '1G6MG5R24TU110001';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'AUTUMN METALLIC' LIMIT 1) WHERE vin = '1G6MG5R26TU110002';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'MAHOGANY METALLIC' LIMIT 1) WHERE vin = '1G6MG5R28TU110003';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'CYBER YELLOW METALLIC' LIMIT 1) WHERE vin = '1G6MG5R2XTU110004';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'MANHATTAN METALLIC' LIMIT 1) WHERE vin = '1G6MG5R21TU110005';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'ASPEN METALLIC' LIMIT 1) WHERE vin = '1G6MG5R23TU110006';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'INFRARED TINTCOAT' LIMIT 1) WHERE vin = '1G6MG5R25TU110007';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'ROSEWOOD METALLIC' LIMIT 1) WHERE vin = '1G6MG5R27TU110008';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'CRYSTAL WHITE TRICOAT' LIMIT 1) WHERE vin = '1G6MG5R2XTU120001';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'ARC BLUE METALLIC' LIMIT 1) WHERE vin = '1G6MG5R21TU120002';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'ZENITH METALLIC' LIMIT 1) WHERE vin = '1G6MG5R23TU120003';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'DARK MOCHA METALLIC' LIMIT 1) WHERE vin = '1G6MG5R27TU120005';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'HYDRANGEA METALLIC' LIMIT 1) WHERE vin = '1G6MG5R29TU120006';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'CASPIA TRICOAT' LIMIT 1) WHERE vin = '1G6MG5R20TU120007';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'KINGFISHER METALLIC' LIMIT 1) WHERE vin = '1G6MG5R24TU120009';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'SIKU TRICOAT' LIMIT 1) WHERE vin = '1G6MG5R20TU120010';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'EMERALD LAKE METALLIC' LIMIT 1) WHERE vin = '1G6MG5R24TU120012';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'GALACTIC GRAY METALLIC' LIMIT 1) WHERE vin = '1G6MG5R28TU120014';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'RIFT METALLIC' LIMIT 1) WHERE vin = '1G6MG5R23TU120017';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'LIQUID STEEL TRICOAT' LIMIT 1) WHERE vin = '1G6MG5R25TU120018';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'SHIBORI METALLIC' LIMIT 1) WHERE vin = '1G6MG5R27TU120019';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'BELMONT METALLIC' LIMIT 1) WHERE vin = '1G6MG5R23TU120020';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'JINX TRICOAT' LIMIT 1) WHERE vin = '1G6MG5R25TU120021';

-- Curated by Cadillac CT5 exterior colors and VIN updates (2026-12-17)
INSERT INTO Colors (color_name, rpo_code) VALUES ('KINGFISHER METALLIC', 'G8L') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(NULLIF(rpo_code, ''), 'N/A'), 'G8L');
INSERT INTO Colors (color_name, rpo_code) VALUES ('BELMONT METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('MOONGLOW FROST', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('WICKED METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');
INSERT INTO Colors (color_name, rpo_code) VALUES ('DEEP NOIR METALLIC', 'N/A') ON DUPLICATE KEY UPDATE rpo_code = COALESCE(NULLIF(rpo_code, ''), 'N/A');

UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'KINGFISHER METALLIC' LIMIT 1) WHERE vin = '1G6D25R60TA760043';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'BELMONT METALLIC' LIMIT 1) WHERE vin = '1G6D25R63TA760036';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'MOONGLOW FROST' LIMIT 1) WHERE vin = '1G6D25R64TA760028';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'WICKED METALLIC' LIMIT 1) WHERE vin = '1G6D35R63TA710038';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'DEEP NOIR METALLIC' LIMIT 1) WHERE vin = '1G6D25R62TA760044';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'WICKED METALLIC' LIMIT 1) WHERE vin = '1G6D25R68TA760047';
UPDATE Vehicles SET color_id = (SELECT color_id FROM Colors WHERE color_name = 'WICKED METALLIC' LIMIT 1) WHERE vin = '1G6D25R66TA760001';

-- Set Engine RPO
select * from Engines;
update Engines SET engine_rpo = "LS6" WHERE engine_id = 24;

-- Find RPO codes by model for gm-rpo-images script
SELECT DISTINCT
    o.option_code AS rpo_code
FROM 
    Options o
JOIN 
    Vehicles v ON o.vehicle_id = v.vehicle_id
WHERE 
    v.model = 'SIERRA EV'
ORDER BY 
    o.option_code;
    
select * from Vehicles where dealer_id = 276;
select * from Vehicles where dealer_id = 120006;
select * from Dealers where dealer_name = 'JACK HANANIA CHEVROLET';
update Vehicles set dealer_id = 120006 where vin = '1G1YA2D4XS5101800';
select * from Vehicles where vin = '1G1YF3D32T5605046';

DELETE FROM Dealers
WHERE NOT EXISTS (
    SELECT 1 
    FROM Vehicles v 
    WHERE v.dealer_id = Dealers.dealer_id
);
