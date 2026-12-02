function createDatabaseInitializer(pool) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool with query() is required.");
  }
  let initializationPromise = null;
  return function initializeDatabase() {
    if (!initializationPromise) {
      let attempt;
      attempt = Promise.resolve()
        .then(() => pool.query("SELECT 1 AS ok"))
        .catch((error) => {
          if (initializationPromise === attempt) initializationPromise = null;
          throw error;
        });
      initializationPromise = attempt;
    }
    return initializationPromise;
  };
}

module.exports = { createDatabaseInitializer };
