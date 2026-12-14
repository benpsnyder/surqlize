DEFINE TABLE person TYPE NORMAL SCHEMAFULL;
DEFINE FIELD id ON person TYPE string;
DEFINE FIELD name ON person TYPE string;
DEFINE FIELD age ON person TYPE int;
DEFINE FIELD city ON person TYPE string;
DEFINE INDEX by_city ON person FIELDS city;
