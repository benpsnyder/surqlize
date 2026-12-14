SELECT name, age FROM person
WHERE age >= $minimum AND city = $city
ORDER BY name;
