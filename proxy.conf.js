/** The development server passes API requests on to the server that runs next to it. */
export default {
  '/api': { target: `http://localhost:${process.env['API_PORT'] ?? 3000}` },
};
