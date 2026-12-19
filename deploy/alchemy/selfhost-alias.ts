export default {
  fetch(request: Request, env: { OPEN_SEO: Fetcher }): Promise<Response> {
    return env.OPEN_SEO.fetch(request);
  },
};
