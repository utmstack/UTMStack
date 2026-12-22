package docker

import (
	"fmt"
	"strconv"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/system"
	"github.com/utmstack/UTMStack/installer/utils"
	"gopkg.in/yaml.v3"
)

// The third-party images come from our registry, copied by .github/workflows/mirror-third-party-images.yml
// from the list in .github/mirrored-images.json: a Docker Hub outage cannot stop an instance from
// starting, and an upstream tag cannot change under it. Change a version in both places.
const (
	clickHouseImage = "ghcr.io/utmstack/utmstack/clickhouse:25.8"
	natsImage       = "ghcr.io/utmstack/utmstack/nats:2.10-alpine"
	valkeyImage     = "ghcr.io/utmstack/utmstack/valkey:9-alpine"
)

type Logging struct {
	Driver  *string        `yaml:"driver,omitempty"`
	Options map[string]any `yaml:"options,omitempty"`
}

type Placement struct {
	Constraints []string          `yaml:"constraints,omitempty"`
	Preferences map[string]string `yaml:"preferences,omitempty"`
}

type Deploy struct {
	Mode           *string           `yaml:"mode,omitempty"`
	Replicas       *int              `yaml:"replicas,omitempty"`
	EndpointMode   *string           `yaml:"endpoint_mode,omitempty"`
	Labels         map[string]string `yaml:"labels,omitempty"`
	Placement      *Placement        `yaml:"placement,omitempty"`
	Resources      *Resources        `yaml:"resources,omitempty"`
	RestartPolicy  *RestartPolicy    `yaml:"restart_policy,omitempty"`
	RollbackConfig *RUConfig         `yaml:"rollback_config,omitempty"`
	UpdateConfig   *RUConfig         `yaml:"update_config,omitempty"`
}

type RUConfig struct {
	Parallelism     *int     `yaml:"parallelism,omitempty"`
	Delay           *string  `yaml:"delay,omitempty"`
	FailureAction   *string  `yaml:"failure_action,omitempty"`
	Monitor         *string  `yaml:"monitor,omitempty"`
	MaxFailureRatio *float64 `yaml:"max_failure_ratio,omitempty"`
	Order           *string  `yaml:"order,omitempty"`
}

type RestartPolicy struct {
	Condition   *string `yaml:"condition,omitempty"`
	Delay       *string `yaml:"delay,omitempty"`
	MaxAttempts *int    `yaml:"max_attempts,omitempty"`
	Window      *string `yaml:"window,omitempty"`
}

type Res struct {
	CPUs    *string          `yaml:"cpus,omitempty"`
	Memory  *string          `yaml:"memory,omitempty"`
	Devices []map[string]any `yaml:"devices,omitempty"`
}

type Resources struct {
	Limits       *Res `yaml:"limits,omitempty"`
	Reservations *Res `yaml:"reservations,omitempty"`
}

type Service struct {
	Image       *string  `yaml:"image,omitempty"`
	Volumes     []string `yaml:"volumes,omitempty"`
	Ports       []string `yaml:"ports,omitempty"`
	Environment []string `yaml:"environment,omitempty"`
	DependsOn   []string `yaml:"depends_on,omitempty"`
	Logging     *Logging `yaml:"logging,omitempty"`
	Deploy      *Deploy  `yaml:"deploy,omitempty"`
	Command     []string `yaml:"command,omitempty,flow"`
}

type Volume map[string]any

type Compose struct {
	Volumes  map[string]Volume  `yaml:"volumes,omitempty"`
	Services map[string]Service `yaml:"services,omitempty"`
}

func (c *Compose) Encode() ([]byte, error) {
	b, err := yaml.Marshal(c)
	if err != nil {
		return nil, err
	}

	return b, nil
}

func (c *Compose) Populate(conf *config.Config, stack *StackConfig) error {
	err := SetPluginsConfigs(conf, stack)
	if err != nil {
		return err
	}

	// Before any service is declared: the store cannot create its own tables.
	if err := writeClickHouseSchema(stack.ClickHouseSchema); err != nil {
		return err
	}
	if err := writeClickHouseSettings(stack.ClickHouseConf, stack.ServiceResources["clickhouse"].AssignedMemory); err != nil {
		return err
	}
	if err := writeClickHouseServer(stack.ClickHouseConfigD); err != nil {
		return err
	}

	c.Services = make(map[string]Service)
	c.Volumes = make(map[string]Volume)

	pManager := Placement{
		Constraints: []string{"node.role == manager"},
	}

	dLogging := Logging{
		Driver: utils.PointerOf[string]("json-file"),
		Options: map[string]any{
			"max-size": "50m",
		},
	}

	agentManagerMem := stack.ServiceResources["agentmanager"].AssignedMemory
	c.Services["agentmanager"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/agent-manager:${UTMSTACK_TAG}"),
		Volumes: []string{
			stack.Cert + ":/cert",
			conf.UpdatesFolder + ":/updates",
		},
		Environment: []string{
			"DB_PATH=/data/utmstack.db",
			"INTERNAL_KEY=" + conf.InternalKey,
			"ENCRYPTION_KEY=" + conf.InternalKey,
			"UTM_HOST=http://backend:8080",
			"DB_USER=postgres",
			"DB_PASSWORD=" + conf.Password,
			"DB_HOST=postgres",
			"DB_PORT=5432",
			"DB_NAME=agentmanager",
			"PANEL_SERV_NAME=http://backend:8080",
			"VALKEY_ADDR=valkey:6379",
			"VALKEY_PASSWORD=" + conf.Password,
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", agentManagerMem)),
				},
			},
		},
		DependsOn: []string{
			"postgres",
			"valkey",
		},
	}

	postgresMem := stack.ServiceResources["postgres"].AssignedMemory
	c.Services["postgres"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/postgres:latest"),
		Environment: []string{
			"POSTGRES_PASSWORD=" + conf.Password,
			"PGDATA=/var/lib/postgresql/data/pgdata",
		},
		Volumes: []string{
			"postgres_data:/var/lib/postgresql/data",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", postgresMem)),
				},
			},
		},
		Command: []string{"postgres", "-c", "shared_buffers=256MB", "-c", "max_connections=1000"},
	}

	frontEndMem := stack.ServiceResources["frontend"].AssignedMemory
	c.Services["frontend"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/frontend:${UTMSTACK_TAG}"),
		DependsOn: []string{
			"backend",
		},
		// The one port still published, and only so the host's nginx can reach
		// into the overlay — everything a customer opens is 443 in front of it.
		Ports: []string{
			"10001:80",
		},
		Volumes: []string{
			stack.Cert + ":/etc/nginx/cert",
			stack.FrontEndNginx + ":/etc/nginx/conf.d",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", frontEndMem)),
				},
			},
		},
	}

	backendMem := stack.ServiceResources["backend"].AssignedMemory
	backendEnv := []string{
		"SERVER_NAME=" + conf.ServerName,
		"DB_USER=postgres",
		"DB_PASS=" + conf.Password,
		"DB_HOST=postgres",
		"DB_PORT=5432",
		"DB_NAME=utmstack",
		"STORAGE_CONFIG_PATH=/var/lib/storage/storage.yaml",
		"INTERNAL_KEY=" + conf.InternalKey,
		"ENCRYPTION_KEY=" + conf.InternalKey,
		"GRPC_AGENT_MANAGER_HOST=agentmanager",
		"GRPC_AGENT_MANAGER_PORT=9000",
		"EVENT_PROCESSOR_HOST=event-processor-manager",
		"EVENT_PROCESSOR_PORT=9002",
		"SOC_AI_BASE_URL=http://soc-ai:8090",
		"PLAYGROUND_BASE_URL=http://event-processor-manager:8091",
		"VALKEY_ADDR=valkey:6379",
		"VALKEY_PASSWORD=" + conf.Password,
		// Where the module configuration of the integrations is kept, encrypted.
		"NATS_URL=nats://nats:4222",
		"UPLOAD_DIR=/uploads",
		"CLICKHOUSE_CONFIG_DIR=/clickhouse-conf",
		"UTMSTACK_ADMIN_PASSWORD=" + conf.Password,
	}

	// Disable TFA in dev and rc (internal testing channels)
	if conf.Branch == "dev" || conf.Branch == "rc" {
		backendEnv = append(backendEnv, "APP_TFA_ENABLED=false")
	}
	// DEV_MODE (CORS for localhost) is only for dev — rc runs in prod mode
	if conf.Branch == "dev" {
		backendEnv = append(backendEnv, "DEV_MODE=true")
	}

	c.Services["backend"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/backend:${UTMSTACK_TAG}"),
		DependsOn: []string{
			"postgres",
			"clickhouse",
			"agentmanager",
			"nats",
		},
		Environment: backendEnv,
		Volumes: []string{
			conf.UpdatesFolder + ":/updates",
			utils.MakeDir(0777, conf.DataDir, "uploads") + ":/uploads",
			utils.MakeDir(0777, conf.DataDir, "storage") + ":/var/lib/storage",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "soar") + ":/workdir/soar",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "compliance") + ":/workdir/compliance",
			// Shared with the event-processor: the backend authors the rules and
			// pipeline (tenants/patterns/filters); the EP reads the same host dirs.
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "rules") + ":/workdir/rules",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "pipeline") + ":/workdir/pipeline",
			// Where cold storage is declared to ClickHouse, which reads the same
			// directory read-only.
			stack.ClickHouseConfigD + ":/clickhouse-conf",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", backendMem)),
				},
			},
		},
	}

	workerMem := stack.ServiceResources["event-processor-worker"].AssignedMemory
	managerMem := stack.ServiceResources["event-processor-manager"].AssignedMemory
	if stack.OpenSearchEnabled {
		osMem := system.GetOddValue(stack.ServiceResources["opensearch"].AssignedMemory)
		osName := stack.OpenSearchServiceName
		c.Services["node1"] = Service{
			Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/opensearch:latest"),
			Volumes: []string{
				stack.ESData + ":/usr/share/opensearch/data",
				stack.ESBackups + ":/usr/share/opensearch/backups",
				stack.Cert + ":/usr/share/opensearch/config/certificates:ro",
			},
			Environment: []string{
				"cluster.name=utmstack",
				"node.name=" + osName,
				"discovery.seed_hosts=" + osName,
				"cluster.initial_master_nodes=" + osName,
				"bootstrap.memory_lock=false",
				"OPENSEARCH_INITIAL_ADMIN_PASSWORD=" + conf.OpenSearchPassword,
				"JAVA_HOME=/usr/share/opensearch/jdk",
				"action.auto_create_index=true",
				"compatibility.override_main_response_version=true",
				"path.repo=/usr/share/opensearch",
				fmt.Sprintf("OPENSEARCH_JAVA_OPTS=-Xms%dm -Xmx%dm", osMem/2, osMem/2),
				"network.host=0.0.0.0",
			},
			Logging: &dLogging,
			Deploy: &Deploy{
				Placement: &pManager,
				Resources: &Resources{
					Limits: &Res{
						Memory: utils.PointerOf[string](fmt.Sprintf("%vM", osMem)),
					},
					Reservations: &Res{
						Memory: utils.PointerOf[string](fmt.Sprintf("%vM", osMem/2)),
					},
				},
			},
		}
	}

	c.Services["event-processor-worker"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/eventprocessor:${UTMSTACK_TAG}"),
		DependsOn: utils.Mode(conf.ServerType, map[string]any{
			"aio": []string{
				"postgres",
				"clickhouse",
				"nats",
				"backend",
			},
			"cloud": []string{
				"postgres",
				"clickhouse",
				"nats",
				"backend",
			},
		}).([]string),
		Volumes: []string{
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "pipeline") + ":/workdir/pipeline",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "logs") + ":/workdir/logs",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "rules") + ":/workdir/rules/utmstack",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "soar") + ":/workdir/soar",
			stack.Cert + ":/cert",
			conf.UpdatesFolder + ":/updates",
		},
		Environment: []string{
			"WORK_DIR=/workdir",
			"LOG_LEVEL=200",
			"GIN_MODE=release",
			"MODE=worker",
			"NATS_URL=nats://nats:4222",
			"INGEST_STREAM_MAX_BYTES=" + strconv.FormatUint(system.IngestQueueMaxBytes(stack.NATSData), 10),
			"UTM_EVENT_KEY=log",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Mode: utils.PointerOf[string]("global"),
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", workerMem)),
				},
			},
		},
	}

	c.Services["event-processor-manager"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/eventprocessor:${UTMSTACK_TAG}"),
		DependsOn: utils.Mode(conf.ServerType, map[string]any{
			"aio": []string{
				"postgres",
				"clickhouse",
				"nats",
				"backend",
			},
			"cloud": []string{
				"postgres",
				"clickhouse",
				"nats",
				"backend",
			},
		}).([]string),
		Volumes: []string{
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "pipeline") + ":/workdir/pipeline",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "rules") + ":/workdir/rules/utmstack",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "logs") + ":/workdir/logs",
			utils.MakeDir(0777, stack.EventsEngineWorkdir, "soar") + ":/workdir/soar",
			stack.Cert + ":/cert",
			conf.UpdatesFolder + ":/updates",
		},
		Environment: []string{
			"WORK_DIR=/workdir",
			"LOG_LEVEL=200",
			"GIN_MODE=release",
			"MODE=manager",
			"NODE_NAME=manager",
			"UTM_EVENT_KEY=log",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &Placement{
				Constraints: []string{"node.role == manager"},
			},
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", managerMem)),
				},
			},
		},
	}

	clickHouseMem := stack.ServiceResources["clickhouse"].AssignedMemory
	c.Services["clickhouse"] = Service{
		Image: utils.PointerOf[string](clickHouseImage),
		Volumes: []string{
			stack.ClickHouseData + ":/var/lib/clickhouse",
			// Runs on every start (CLICKHOUSE_ALWAYS_RUN_INITDB_SCRIPTS=1).
			stack.ClickHouseSchema + ":/docker-entrypoint-initdb.d:ro",
			stack.ClickHouseConf + "/" + settingsFileName + ":/etc/clickhouse-server/users.d/" + settingsFileName + ":ro",
			// Read-only here and writable in the backend: one writer, one reader.
			stack.ClickHouseConfigD + ":/etc/clickhouse-server/config.d:ro",
			stack.ClickHouseCold + ":/mnt/utmstack-cold",
		},
		Environment: []string{
			"CLICKHOUSE_DB=utmstack",
			"CLICKHOUSE_PASSWORD=" + conf.Password,
			"CLICKHOUSE_ALWAYS_RUN_INITDB_SCRIPTS=1",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", clickHouseMem)),
				},
			},
		},
	}

	natsMem := stack.ServiceResources["nats"].AssignedMemory
	c.Services["nats"] = Service{
		Image: utils.PointerOf[string](natsImage),
		Volumes: []string{
			stack.NATSData + ":/data",
		},
		// JetStream on disk: the queue between ingest and processing has to
		// survive a restart of either side.
		Command: []string{"-js", "-sd", "/data"},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", natsMem)),
				},
			},
		},
	}

	valkeyMem := stack.ServiceResources["valkey"].AssignedMemory
	c.Services["valkey"] = Service{
		Image: utils.PointerOf[string](valkeyImage),
		Volumes: []string{
			stack.ValkeyData + ":/data",
		},
		// Holds the shared auth cache, which is rebuildable, so eviction under
		// pressure is preferable to refusing writes.
		Command: []string{
			"valkey-server", "--requirepass", conf.Password,
			"--maxmemory-policy", "allkeys-lru",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", valkeyMem)),
				},
			},
		},
	}

	logInputMem := stack.ServiceResources["log-input"].AssignedMemory
	c.Services["log-input"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/log-input:${UTMSTACK_TAG}"),
		DependsOn: []string{
			"nats",
			"valkey",
			"agentmanager",
		},
		Volumes: []string{
			stack.Cert + ":/cert",
		},
		Environment: []string{
			"NATS_URL=nats://nats:4222",
			"VALKEY_ADDR=valkey:6379",
			"VALKEY_PASSWORD=" + conf.Password,
			"AGENT_MANAGER=agentmanager:9000",
			"BACKEND=http://backend:8080",
			"INTERNAL_KEY=" + conf.InternalKey,
			"CERTS_FOLDER=/cert",
		},
		Logging: &dLogging,
		// Global rather than replicated: this is what agents connect to, and it
		// holds no state of its own, so one per node is the cheapest way to
		// scale it with the cluster.
		Deploy: &Deploy{
			Mode: utils.PointerOf[string]("global"),
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", logInputMem)),
				},
			},
		},
	}

	// The SOC agent runs on its own. New alerts reach it through NATS, with their dossier already worked
	// out by the backend; the model it uses is the tenant's, from the configuration the backend keeps in
	// NATS (decrypted with the same key); and it works on the SIEM through the backend's MCP tools.
	socAIMem := stack.ServiceResources["soc-ai"].AssignedMemory
	c.Services["soc-ai"] = Service{
		Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/soc-ai:${UTMSTACK_TAG}"),
		DependsOn: []string{
			"nats",
			"backend",
		},
		Environment: []string{
			"BACKEND_URL=http://backend:8080",
			"INTERNAL_KEY=" + conf.InternalKey,
			"ENCRYPTION_KEY=" + conf.InternalKey,
			"NATS_URL=nats://nats:4222",
			"HTTP_PORT=8090",
		},
		Logging: &dLogging,
		Deploy: &Deploy{
			Placement: &pManager,
			Resources: &Resources{
				Limits: &Res{
					Memory: utils.PointerOf[string](fmt.Sprintf("%vM", socAIMem)),
				},
			},
		},
	}

	// The pullers run on their own, outside the event processor, and nothing is shared with them
	// from disk: they publish logs to NATS, read their module configuration from NATS (decrypted
	// with the same key the backend encrypts it with) and take their leases and cursors from NATS,
	// so more than one of them can run without ingesting the same unit twice.
	for _, name := range Integrations {
		svc := integrationServiceName(name)
		mem := stack.ServiceResources[svc].AssignedMemory

		env := []string{
			"NATS_URL=nats://nats:4222",
			"ENCRYPTION_KEY=" + conf.InternalKey,
			"LOG_LEVEL=200",
		}

		var volumes []string
		var ports []string

		if name == "bitdefender" {
			// GravityZone pushes over HTTPS on 8000 with this certificate
			// (matching integrations/bitdefender/config/template.go).
			volumes = append(volumes, stack.Cert+":/cert")
			env = append(env, "CERTS_FOLDER=/cert")
			ports = []string{"8000:8000"}
		}

		c.Services[svc] = Service{
			Image: utils.PointerOf[string]("ghcr.io/utmstack/utmstack/" + name + ":${UTMSTACK_TAG}"),
			DependsOn: []string{
				"nats",
				"backend",
			},
			Ports:       ports,
			Volumes:     volumes,
			Environment: env,
			Logging:     &dLogging,
			Deploy: &Deploy{
				Placement: &pManager,
				Resources: &Resources{
					Limits: &Res{
						Memory: utils.PointerOf[string](fmt.Sprintf("%vM", mem)),
					},
				},
			},
		}
	}

	c.Volumes["postgres_data"] = Volume{
		"external": false,
	}

	return nil
}
