// node-postgres represents a SQL DATE as midnight in the process timezone.
// Taking its UTC ISO day can subtract a day; a SQL DATE has no timezone.
function postgresDateOnly(value) {
  if (!(value instanceof Date)) return String(value);
  return [String(value.getFullYear()).padStart(4, "0"),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0")].join("-");
}
module.exports = { postgresDateOnly };
