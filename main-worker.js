// Enhanced main worker with resource limits and monitoring
export default {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const pathSegments = url.pathname.split('/').filter(p => p);
      
      console.log(`Request: ${request.method} ${url.pathname}`);
      
      // Route: /worker/{workerName}/{...rest}
      if (pathSegments[0] === 'worker' && pathSegments[1]) {
        const workerName = pathSegments[1];
        const remainingPath = '/' + pathSegments.slice(2).join('/');
        return await this.executeWorkerFromKV(workerName, request, env, ctx, remainingPath);
      }
      
      // Route: /deploy/{workerName} - Deploy new worker code
      if (pathSegments[0] === 'deploy' && pathSegments[1] && request.method === 'POST') {
        const workerName = pathSegments[1];
        return await this.deployWorker(workerName, request, env);
      }
      
      // Route: /list - List all deployed workers
      if (pathSegments[0] === 'list') {
        return await this.listWorkers(env);
      }
      
      // Route: /metrics - Get platform and worker metrics
      if (pathSegments[0] === 'metrics') {
        return await this.getMetrics(env);
      }
      
      // Route: /metrics/{workerName} - Get specific worker metrics
      if (pathSegments[0] === 'metrics' && pathSegments[1]) {
        return await this.getWorkerMetrics(pathSegments[1], env);
      }
      
      // Route: /delete/{workerName} - Delete a worker
      if (pathSegments[0] === 'delete' && pathSegments[1] && request.method === 'DELETE') {
        const workerName = pathSegments[1];
        return await this.deleteWorker(workerName, env);
      }
      
      // Default route - show platform info
      return new Response(`
  🚀 Dynamic Worker Platform with Monitoring
  
  Available endpoints:
  - POST /deploy/{name} - Deploy a new worker
  - GET /worker/{name}/... - Execute a deployed worker  
  - GET /list - List all deployed workers
  - GET /metrics - Get platform metrics
  - GET /metrics/{name} - Get worker-specific metrics
  - DELETE /delete/{name} - Delete a worker
  
  Platform is running and ready!
  WorkerLoader: ${env.loader ? '✅' : '❌'}
  KV Storage: ${env.WORKER_STORAGE ? '✅' : '❌'}
  `, {
        headers: { 'Content-Type': 'text/plain' }
      });
    },
  
    async executeWorkerFromKV(workerName, request, env, ctx, remainingPath) {
      const startTime = Date.now();
      let success = false;
      let errorMessage = null;
      
      try {
        console.log(`Loading worker: ${workerName}`);
        
        // Get worker code from KV
        const workerCodeJson = await env.WORKER_STORAGE.get(workerName);
        if (!workerCodeJson) {
          throw new Error(`Worker '${workerName}' not found`);
        }
  
        const workerDefinition = JSON.parse(workerCodeJson);
        console.log(`Worker definition loaded for: ${workerName}`);
        
        // Resource limits check
        await this.checkResourceLimits(workerDefinition, workerName);
        
        // Use WorkerLoader to create and execute the worker
        const worker = env.loader.get(workerName, () => {
          console.log(`Creating new worker instance: ${workerName}`);
          return {
            compatibilityDate: workerDefinition.compatibilityDate || '2025-01-01',
            compatibilityFlags: workerDefinition.compatibilityFlags || [],
            mainModule: workerDefinition.mainModule || 'index.js',
            modules: workerDefinition.modules,
            env: workerDefinition.env || {},
          };
        });
  
        // Create new request with the remaining path
        const newUrl = new URL(request.url);
        newUrl.pathname = remainingPath || '/';
        
        const newRequest = new Request(newUrl.toString(), {
          method: request.method,
          headers: request.headers,
          body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined
        });
  
        console.log(`Executing worker ${workerName} with path: ${remainingPath}`);
        
        // Execute worker with timeout
        const workerResponse = await this.executeWithTimeout(
          worker.getEntrypoint().fetch(newRequest),
          workerDefinition.limits?.timeout || 30000 // 30 second default timeout
        );
        
        success = true;
        
        // Add monitoring headers
        const response = new Response(workerResponse.body, {
          status: workerResponse.status,
          statusText: workerResponse.statusText,
          headers: workerResponse.headers
        });
        
        response.headers.set('X-Worker-Name', workerName);
        response.headers.set('X-Platform', 'dynamic-workerd');
        response.headers.set('X-Execution-Time', `${Date.now() - startTime}ms`);
        
        // Record metrics
        await this.recordMetrics(workerName, {
          executionTime: Date.now() - startTime,
          success: true,
          statusCode: workerResponse.status,
          timestamp: new Date().toISOString()
        }, env);
        
        return response;
        
      } catch (error) {
        errorMessage = error.message;
        console.error(`Error executing worker ${workerName}:`, error);
        
        // Record error metrics
        await this.recordMetrics(workerName, {
          executionTime: Date.now() - startTime,
          success: false,
          error: error.message,
          timestamp: new Date().toISOString()
        }, env);
        
        return new Response(`❌ Error executing worker: ${error.message}`, { 
          status: 500,
          headers: { 
            'Content-Type': 'text/plain',
            'X-Worker-Name': workerName,
            'X-Error': error.message,
            'X-Execution-Time': `${Date.now() - startTime}ms`
          }
        });
      }
    },
  
    async checkResourceLimits(workerDefinition, workerName) {
      // Check code size limit
      const codeSize = JSON.stringify(workerDefinition.modules).length;
      const maxCodeSize = workerDefinition.limits?.maxCodeSize || 1024 * 1024; // 1MB default
      
      if (codeSize > maxCodeSize) {
        throw new Error(`Worker code size (${codeSize} bytes) exceeds limit (${maxCodeSize} bytes)`);
      }
      
      // Check module count limit
      const moduleCount = Object.keys(workerDefinition.modules).length;
      const maxModules = workerDefinition.limits?.maxModules || 50;
      
      if (moduleCount > maxModules) {
        throw new Error(`Module count (${moduleCount}) exceeds limit (${maxModules})`);
      }
      
      console.log(`Resource check passed for ${workerName}: ${codeSize} bytes, ${moduleCount} modules`);
    },
  
    async executeWithTimeout(promise, timeoutMs) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Worker execution timeout after ${timeoutMs}ms`));
        }, timeoutMs);
        
        promise
          .then(result => {
            clearTimeout(timeout);
            resolve(result);
          })
          .catch(error => {
            clearTimeout(timeout);
            reject(error);
          });
      });
    },
  
    async recordMetrics(workerName, metrics, env) {
      try {
        const metricsKey = `metrics:${workerName}:${Date.now()}`;
        await env.WORKER_STORAGE.put(metricsKey, JSON.stringify(metrics), {
          expirationTtl: 7 * 24 * 60 * 60 // 7 days
        });
        
        // Also update aggregated metrics
        const aggregateKey = `metrics:aggregate:${workerName}`;
        const existing = await env.WORKER_STORAGE.get(aggregateKey);
        const aggregate = existing ? JSON.parse(existing) : {
          totalRequests: 0,
          successCount: 0,
          errorCount: 0,
          avgExecutionTime: 0,
          lastUpdated: null
        };
        
        aggregate.totalRequests++;
        if (metrics.success) {
          aggregate.successCount++;
        } else {
          aggregate.errorCount++;
        }
        
        // Calculate rolling average execution time
        aggregate.avgExecutionTime = ((aggregate.avgExecutionTime * (aggregate.totalRequests - 1)) + metrics.executionTime) / aggregate.totalRequests;
        aggregate.lastUpdated = metrics.timestamp;
        
        await env.WORKER_STORAGE.put(aggregateKey, JSON.stringify(aggregate));
      } catch (error) {
        console.error('Failed to record metrics:', error);
      }
    },
  
    async getMetrics(env) {
      try {
        const list = await env.WORKER_STORAGE.list();
        const workerMetrics = {};
        let totalRequests = 0;
        let totalWorkers = 0;
        
        if (Array.isArray(list)) {
          for (const item of list) {
            if (item.name && item.name.startsWith('metrics:aggregate:')) {
              const workerName = item.name.replace('metrics:aggregate:', '');
              const metricsData = JSON.parse(await env.WORKER_STORAGE.get(item.name));
              workerMetrics[workerName] = metricsData;
              totalRequests += metricsData.totalRequests;
              totalWorkers++;
            }
          }
        }
        
        return new Response(JSON.stringify({
          platform: {
            totalWorkers,
            totalRequests,
            uptime: Date.now(), // Simple uptime approximation
            timestamp: new Date().toISOString()
          },
          workers: workerMetrics
        }, null, 2), {
          headers: { 'Content-Type': 'application/json' }
        });
        
      } catch (error) {
        return new Response(`❌ Error getting metrics: ${error.message}`, {
          status: 500,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    },
  
    async getWorkerMetrics(workerName, env) {
      try {
        const aggregateKey = `metrics:aggregate:${workerName}`;
        const metricsData = await env.WORKER_STORAGE.get(aggregateKey);
        
        if (!metricsData) {
          return new Response(`❌ No metrics found for worker '${workerName}'`, {
            status: 404,
            headers: { 'Content-Type': 'text/plain' }
          });
        }
        
        const metrics = JSON.parse(metricsData);
        
        // Get recent individual metrics (last 10 requests)
        const list = await env.WORKER_STORAGE.list();
        const recentMetrics = [];
        
        if (Array.isArray(list)) {
          const recentKeys = list
            .filter(item => item.name && item.name.startsWith(`metrics:${workerName}:`))
            .sort((a, b) => b.name.localeCompare(a.name)) // Sort by timestamp descending
            .slice(0, 10);
          
          for (const key of recentKeys) {
            const data = JSON.parse(await env.WORKER_STORAGE.get(key.name));
            recentMetrics.push(data);
          }
        }
        
        return new Response(JSON.stringify({
          worker: workerName,
          aggregate: metrics,
          recent: recentMetrics,
          successRate: metrics.totalRequests > 0 ? (metrics.successCount / metrics.totalRequests * 100).toFixed(2) + '%' : 'N/A'
        }, null, 2), {
          headers: { 'Content-Type': 'application/json' }
        });
        
      } catch (error) {
        return new Response(`❌ Error getting worker metrics: ${error.message}`, {
          status: 500,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    },
  
    async deployWorker(workerName, request, env) {
      try {
        console.log(`Deploying worker: ${workerName}`);
        
        const deployment = await request.json();
        
        // Validate deployment structure
        if (!deployment.modules || !deployment.mainModule) {
          return new Response('❌ Invalid deployment: missing modules or mainModule', {
            status: 400,
            headers: { 'Content-Type': 'text/plain' }
          });
        }
  
        // Apply default resource limits if not specified
        if (!deployment.limits) {
          deployment.limits = {
            timeout: 30000,        // 30 seconds
            maxCodeSize: 1048576,  // 1MB
            maxModules: 50,        // 50 modules max
            maxRequests: 1000,     // 1000 requests per minute
          };
        }
  
        // Validate resource limits
        await this.checkResourceLimits(deployment, workerName);
  
        // Add deployment metadata
        deployment.deployedAt = new Date().toISOString();
        deployment.version = deployment.version || '1.0.0';
  
        // Store the worker definition in KV
        await env.WORKER_STORAGE.put(workerName, JSON.stringify(deployment));
        
        console.log(`Worker ${workerName} deployed successfully`);
        
        return new Response(`✅ Worker '${workerName}' deployed successfully
  Version: ${deployment.version}
  Deployed at: ${deployment.deployedAt}
  Resource Limits:
  - Timeout: ${deployment.limits.timeout}ms
  - Max Code Size: ${deployment.limits.maxCodeSize} bytes
  - Max Modules: ${deployment.limits.maxModules}
  - Max Requests/min: ${deployment.limits.maxRequests}`, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' }
        });
        
      } catch (error) {
        console.error(`Error deploying worker ${workerName}:`, error);
        return new Response(`❌ Error deploying worker: ${error.message}`, {
          status: 500,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    },
  
    async listWorkers(env) {
      try {
        const list = await env.WORKER_STORAGE.list();
        const workers = [];
        
        console.log('KV list result:', list);
        
        // The list is an array of objects with name and type properties
        if (Array.isArray(list)) {
          for (const item of list) {
            try {
              // Skip metrics and other non-worker items
              if (!item.name || item.type !== 'file' || item.name.startsWith('metrics:')) continue;
              
              const definition = JSON.parse(await env.WORKER_STORAGE.get(item.name));
              
              // Get metrics for this worker
              const metricsKey = `metrics:aggregate:${item.name}`;
              const metricsData = await env.WORKER_STORAGE.get(metricsKey);
              const metrics = metricsData ? JSON.parse(metricsData) : null;
              
              workers.push({
                name: item.name,
                version: definition.version || 'unknown',
                deployedAt: definition.deployedAt || 'unknown',
                mainModule: definition.mainModule,
                compatibilityDate: definition.compatibilityDate,
                limits: definition.limits || null,
                metrics: metrics ? {
                  totalRequests: metrics.totalRequests,
                  successRate: metrics.totalRequests > 0 ? ((metrics.successCount / metrics.totalRequests) * 100).toFixed(1) + '%' : 'N/A',
                  avgExecutionTime: Math.round(metrics.avgExecutionTime) + 'ms',
                  lastActivity: metrics.lastUpdated
                } : null
              });
            } catch (e) {
              console.error('Error processing worker:', item.name, e);
            }
          }
        }
        
        return new Response(JSON.stringify({
          count: workers.length,
          workers: workers
        }, null, 2), {
          headers: { 'Content-Type': 'application/json' }
        });
        
      } catch (error) {
        console.error('Error in listWorkers:', error);
        return new Response(`❌ Error listing workers: ${error.message}`, {
          status: 500,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    },
  
    async deleteWorker(workerName, env) {
      try {
        // Delete worker definition
        await env.WORKER_STORAGE.delete(workerName);
        
        // Delete associated metrics
        const list = await env.WORKER_STORAGE.list();
        if (Array.isArray(list)) {
          const metricsToDelete = list.filter(item => 
            item.name && item.name.startsWith(`metrics:${workerName}:`)
          );
          
          for (const metric of metricsToDelete) {
            await env.WORKER_STORAGE.delete(metric.name);
          }
          
          // Delete aggregate metrics
          await env.WORKER_STORAGE.delete(`metrics:aggregate:${workerName}`);
        }
        
        return new Response(`✅ Worker '${workerName}' and its metrics deleted successfully`, {
          headers: { 'Content-Type': 'text/plain' }
        });
      } catch (error) {
        return new Response(`❌ Error deleting worker: ${error.message}`, {
          status: 500,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    }
  };