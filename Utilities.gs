/**
 * Standard API response wrapper.
 * Every function exposed to the frontend should return through this
 * so the client always gets a predictable shape: { success, data, error }
 */
function apiResponse(success, data, error) {
  return {
    success: success,
    data: data || null,
    error: error || null,
    timestamp: new Date().toISOString()
  };
}

function generateId(prefix) {
  const stamp = new Date().getTime().toString(36);
  const rand = Math.random().toString(36).substring(2, 7);
  return (prefix ? prefix + "_" : "") + stamp + rand;
}

function logActivity(message) {
  // Placeholder — later this will write to a Logs sheet in the Registry
  Logger.log(message);
}
