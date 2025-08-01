export default {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      
      // Test if WorkerLoader binding exists
      if (url.pathname === '/test-loader') {
        try {
          // Check if loader binding exists
          if (!env.loader) {
            return new Response('❌ WorkerLoader binding not found', { status: 500 });
          }
          
          // Try to create a simple dynamic worker
          const testWorker = env.loader.get('test-dynamic', () => {
            return {
              compatibilityDate: '2025-01-01',
              mainModule: 'index.js',
              modules: {
                'index.js': {
                  js: `export default { 
                    async fetch(request, env, ctx) { 
                      return new Response('Hello from dynamic worker!'); 
                    } 
                  }`
                }
              }
            };
          });
          
          // Test the dynamic worker
          const result = await testWorker.getEntrypoint().fetch(new Request('http://test/'));
          const text = await result.text();
          
          return new Response(`✅ WorkerLoader working! Dynamic worker said: "${text}"`, {
            headers: { 'Content-Type': 'text/plain' }
          });
          
        } catch (error) {
          return new Response(`❌ WorkerLoader error: ${error.message}`, { 
            status: 500,
            headers: { 'Content-Type': 'text/plain' }
          });
        }
      }
      
      return new Response(`
  🧪 WorkerLoader Test Server
  
  Available endpoints:
  - GET /test-loader - Test if WorkerLoader is working
  
  Bindings available:
  - WORKER_STORAGE: ${env.WORKER_STORAGE ? '✅' : '❌'}
  - loader: ${env.loader ? '✅' : '❌'}
  `, {
        headers: { 'Content-Type': 'text/plain' }
      });
    }
  };