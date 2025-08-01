export default {
    async fetch(request, env, ctx) {
      return new Response('Hello from workerd! Basic setup is working.', {
        headers: { 'Content-Type': 'text/plain' }
      });
    }
  };