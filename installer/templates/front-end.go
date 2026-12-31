package templates

const FrontEnd string = `map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

# Only trust X-Real-IP when the request came through the host nginx proxy,
# proven by the shared secret header it injects (and overwrites on ingress).
# Without this, the Swarm ingress mesh IP (e.g. 10.0.0.2) would overwrite
# X-Real-IP and get appended to X-Forwarded-For, breaking API-key IP whitelists.
map $http_x_shared_key $utm_from_host_proxy {
    default          0;
    "{{.SharedKey}}" 1;
}

map "$utm_from_host_proxy:$http_x_real_ip" $utm_client_ip {
    default     $remote_addr;
    "~^1:(.+)$" $1;
}

server {
    listen 80;
    http2 on;
    server_name _;
    resolver 127.0.0.11 valid=10s ipv6=off;

    # Connect to tasks.backend directly instead of the Swarm VIP so backend
    # sees this container's own overlay IP (tasks.frontend) rather than the
    # Swarm VIP SNAT endpoint IP, allowing WatchTrustedProxy to honour XFF.
    set $utmstack_backend http://tasks.backend:8080;
    # https, not http: the dependency server terminates TLS itself with the
    # stack's certificate, which is the same one this proxy is fronted with.
    set $utmstack_agent_manager https://agentmanager:9001;
    set $utmstack_log_input http://log-input:50052;
    set $utmstack_agent_manager_grpc agentmanager:9000;
    set $utmstack_log_input_grpc log-input:50051;
    set $shared_key {{.SharedKey}};
    set $shared_key_header $http_x_shared_key;

    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $utm_client_ip;
    proxy_set_header X-Forwarded-For $utm_client_ip;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_http_version 1.1;
    proxy_read_timeout 900;

    location / {
      root /usr/share/nginx/html;
      index index.html index.htm;
      try_files $uri /index.html =404;
    }

    location /api {
        proxy_pass $utmstack_backend;
        if ($shared_key_header != $shared_key){
             return 403;
        }
    }

    location /api/ping {
        rewrite ^/api/ping$ /api/v1/health break;
        proxy_pass $utmstack_backend;
    }

    location /uploads {
        proxy_pass $utmstack_backend;
    }

    location /swagger {
        proxy_pass $utmstack_backend;
    }

    # The path the agent-manager actually serves. Installers, agents and
    # collectors all fetch binaries here.
    location /private/dependencies {
        proxy_pass $utmstack_agent_manager;
        # A self-signed certificate on an internal name: the hop is inside the
        # overlay, and what authenticates it is not being reachable from outside.

    }

    location /agent.AgentService/ {
        grpc_pass grpcs://$utmstack_agent_manager_grpc;
        grpc_read_timeout 7d;
        grpc_send_timeout 7d;
        client_body_timeout 7d;
        client_max_body_size 0;
        grpc_socket_keepalive on;
    }

    location /agent.PanelService/ {
        grpc_pass grpcs://$utmstack_agent_manager_grpc;
        grpc_read_timeout 7d;
        grpc_send_timeout 7d;
        client_body_timeout 7d;
        client_max_body_size 0;
        grpc_socket_keepalive on;
    }

    location /agent.CollectorService/ {
        grpc_pass grpcs://$utmstack_agent_manager_grpc;
        grpc_read_timeout 7d;
        grpc_send_timeout 7d;
        client_body_timeout 7d;
        client_max_body_size 0;
        grpc_socket_keepalive on;
    }

    location /plugins.Integration/ {
        grpc_pass grpcs://$utmstack_log_input_grpc;
        grpc_read_timeout 7d;
        grpc_send_timeout 7d;
        client_body_timeout 7d;
        client_max_body_size 0;
        grpc_socket_keepalive on;
    }

    location /agent.PingService/ {
        grpc_pass grpcs://$utmstack_agent_manager_grpc;
        grpc_read_timeout 7d;
        grpc_send_timeout 7d;
        client_body_timeout 7d;
        client_max_body_size 0;
        grpc_socket_keepalive on;
    }

    client_max_body_size 200M;
    # A body larger than this goes to a temp file, so the limit is per request
    # in memory: at 200M a few concurrent uploads outgrow the container.
    client_body_buffer_size 2M;
}`
