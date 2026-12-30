// Generated from the Python-owned workspace overlay rules. Do not edit.
export const WORKSPACE_OVERLAY_RULES = {
  "contract_version": 3,
  "serving_endpoints_path": "/api/2.0/serving-endpoints",
  "model_services": {
    "path": "/api/2.1/unity-catalog/model-services",
    "parents": [
      "schemas/system.ai"
    ],
    "query": {
      "view": "FULL"
    },
    "name_prefix": "model-services/",
    "identity_fields": [
      {
        "kind": "served_entity",
        "path": [
          "config",
          "routing",
          "destinations",
          "*",
          "pay_per_token_config",
          "model"
        ],
        "strip_prefix": "models/"
      },
      {
        "kind": "endpoint_name",
        "path": [
          "config",
          "routing",
          "destinations",
          "*",
          "provisioned_throughput_config",
          "model_serving_endpoint"
        ],
        "strip_prefix": "serving-endpoints/"
      },
      {
        "kind": "external_model",
        "path": [
          "config",
          "routing",
          "destinations",
          "*",
          "external_model_config",
          "target",
          "model"
        ]
      }
    ],
    "api_type_tasks": [
      {
        "api_type": "mlflow/v1/chat/completions",
        "task": "llm/v1/chat"
      },
      {
        "api_type": "mlflow/v1/responses",
        "task": "agent/v1/responses"
      },
      {
        "api_type": "anthropic/v1/messages",
        "task": "llm/v1/chat"
      },
      {
        "api_type": "openai/v1/responses",
        "task": "agent/v1/responses"
      },
      {
        "api_type": "mlflow/v1/embeddings",
        "task": "llm/v1/embeddings"
      }
    ],
    "description_fields": [
      [
        "comment"
      ]
    ],
    "external_destination_types": [
      "DESTINATION_TYPE_EXTERNAL_FOUNDATION_MODEL"
    ],
    "foundation_destination_types": [
      "DESTINATION_TYPE_PAY_PER_TOKEN_FOUNDATION_MODEL",
      "DESTINATION_TYPE_PROVISIONED_THROUGHPUT_FOUNDATION_MODEL"
    ],
    "foundation_parents": [
      "schemas/system.ai"
    ]
  },
  "endpoint_kind_precedence": [
    "model_service",
    "serving_endpoint"
  ],
  "invocation": {
    "serving_endpoint_path": "/serving-endpoints/{name}/invocations",
    "unity_gateway_path": "/ai-gateway/{api_type}",
    "default_api_types": {
      "chat": [
        "mlflow/v1/chat/completions",
        "mlflow/v1/responses"
      ],
      "embedding": [
        "mlflow/v1/embeddings"
      ]
    }
  },
  "principal": {
    "path": "/api/2.0/preview/scim/v2/Me",
    "fields": [
      "id",
      "userName"
    ]
  },
  "cache": {
    "refresh_interval_seconds": 300,
    "stale_ttl_seconds": 604800
  },
  "identity_fields": [
    {
      "kind": "endpoint_name",
      "path": [
        "name"
      ]
    },
    {
      "kind": "served_entity",
      "path": [
        "config",
        "served_entities",
        "*",
        "entity_name"
      ]
    },
    {
      "kind": "served_entity",
      "path": [
        "config",
        "served_models",
        "*",
        "model_name"
      ]
    },
    {
      "kind": "foundation_model",
      "path": [
        "config",
        "served_entities",
        "*",
        "foundation_model",
        "name"
      ]
    },
    {
      "kind": "external_model",
      "path": [
        "config",
        "served_entities",
        "*",
        "external_model",
        "name"
      ]
    },
    {
      "kind": "external_model",
      "path": [
        "config",
        "served_entities",
        "*",
        "external_model"
      ],
      "join": [
        "provider",
        "name"
      ]
    }
  ],
  "model_service_prefixes": [
    "system.ai."
  ],
  "display_name_fields": [
    [
      "config",
      "served_entities",
      "*",
      "foundation_model",
      "display_name"
    ]
  ],
  "display_name_tag_keys": [
    "display_name",
    "displayName"
  ],
  "description_fields": [
    [
      "description"
    ],
    [
      "config",
      "served_entities",
      "*",
      "foundation_model",
      "description"
    ]
  ],
  "family_fields": [
    [
      "config",
      "served_entities",
      "*",
      "foundation_model",
      "model_class"
    ]
  ],
  "profile_fields": [
    [
      "config",
      "served_entities",
      "*",
      "foundation_model",
      "ai_gateway_model_profile"
    ]
  ],
  "profile_keys": [
    "quality",
    "speed",
    "cost"
  ],
  "capability_fields": {
    "function_calling": [
      "capabilities",
      "function_calling"
    ],
    "image_input": [
      "capabilities",
      "image_input"
    ],
    "reasoning": [
      "capabilities",
      "reasoning"
    ]
  },
  "task_types": {
    "llm/v1/chat": {
      "type": "chat",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "text"
        ]
      }
    },
    "llm/v1/completions": {
      "type": "chat",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "text"
        ]
      }
    },
    "llm/v1/embeddings": {
      "type": "embedding",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "embedding"
        ]
      }
    },
    "agent/v1/chat": {
      "type": "chat",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "text"
        ]
      }
    },
    "agent/v2/chat": {
      "type": "chat",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "text"
        ]
      }
    },
    "agent/v1/responses": {
      "type": "chat",
      "modalities": {
        "input": [
          "text"
        ],
        "output": [
          "text"
        ]
      }
    }
  },
  "overlay_fields": [
    {
      "target": "name",
      "source": "display_name"
    },
    {
      "target": "description",
      "source": "description"
    },
    {
      "target": "family",
      "source": "family"
    },
    {
      "target": "capabilities.tools",
      "source": "capabilities.function_calling"
    },
    {
      "target": "type",
      "source": "type",
      "unmatched_only": true
    },
    {
      "target": "modalities",
      "source": "modalities",
      "unmatched_only": true
    }
  ],
  "placeholders": {
    "description": "",
    "type": "chat",
    "status": "active",
    "modalities": {
      "input": [],
      "output": []
    },
    "capabilities.responses": false,
    "capabilities.apply_patch": false,
    "capabilities.web_search": false
  },
  "runtime_search_quality": {
    "leaderboard": 50,
    "benchmark": 50,
    "version": 50,
    "freshness": 50,
    "lifecycle": 100
  },
  "provider_prefixes": [
    "alibaba",
    "anthropic",
    "deepseek",
    "google",
    "meta",
    "moonshot",
    "openai",
    "xai",
    "zhipu"
  ],
  "provider_families": [
    "claude",
    "deepseek",
    "gemini",
    "gemma",
    "glm",
    "gpt",
    "grok",
    "gte",
    "bge",
    "kimi",
    "llama",
    "qwen"
  ],
  "workspace_identity": {
    "header_names": [
      "x-databricks-org-id",
      "x-databricks-workspace-id"
    ],
    "host_patterns": [
      "^adb-(\\d+)\\.\\d+\\.azuredatabricks\\.net$",
      "^(\\d+)\\.\\d+\\.gcp\\.databricks\\.com$"
    ],
    "query_parameters": [
      "o"
    ]
  }
} as const;
