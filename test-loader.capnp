using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    (name = "main", worker = .mainWorker),
    (name = "kv-storage", disk = (path = "./kv-data", writable = true)),
  ],

  sockets = [
    ( name = "http",
      address = "*:8080", 
      http = (),
      service = "main"
    ),
  ]
);

const mainWorker :Workerd.Worker = (
  modules = [
    (name = "worker.js", esModule = embed "loader-test-worker.js"),
  ],
  compatibilityDate = "2025-01-01",
  compatibilityFlags = ["experimental"],
  
  bindings = [
    (name = "WORKER_STORAGE", kvNamespace = "kv-storage"),
    (name = "loader", workerLoader = (
      id = "main-worker-loader"
    )),
  ],
);