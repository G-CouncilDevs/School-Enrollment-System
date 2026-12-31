/**
 * Express centralized error handler.
 * Register last in server.js: app.use(errorHandler)
 * Handlers call next(err) to reach this.
 */
export function errorHandler(err, req, res, _next) {
    const status = err.status ?? (err.name === "ValidationError" || err.name === "CastError" ? 400 : 500);
    console.error(`[${req?.method ?? "ERROR"} ${req?.url ?? ""}] ${err.message}`);
    // Internal details stay in the server log; they can include host names or queries.
    res.status(status).json({ error: status >= 500 ? "Internal server error" : err.message });
}
