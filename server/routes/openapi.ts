/**
 * OpenAPI 3.1 document, served at /api/v1/openapi.json and rendered
 * at /api/docs (Swagger UI). Kept hand-written and close to the routes;
 * the API test asserts every documented path actually responds.
 */
const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              requestId: { type: 'string' },
              details: {},
            },
            required: ['code', 'message'],
          },
        },
        required: ['error'],
      },
    },
  },
};

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'UrbanFlow AI API',
    version: '3.0.0',
    description:
      'Traffic congestion analytics and signal timing. Degraded-mode contract: ' +
      'stateless analytics always work; persistence routes return 503 ' +
      'DATABASE_UNAVAILABLE without Postgres; cache falls back to in-memory ' +
      'without Redis. Synthetic demo data is labelled (synthetic: true).',
  },
  servers: [{ url: '/' }],
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: { summary: 'Process liveness', responses: { '200': { description: 'Alive' } } },
    },
    '/ready': {
      get: {
        summary: 'Capability report (database, cache, AI) with degraded list',
        responses: { '200': { description: 'Ready or degraded-but-serving' } },
      },
    },
    '/api/v1/analytics/summary': {
      post: {
        summary: 'Peak periods, bottlenecks, Webster recommendations, queue simulation (cache-aside)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['records'],
                properties: {
                  source: { type: 'string', enum: ['demo', 'upload', 'sensor'] },
                  records: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/TrafficRecord' },
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Analytics summary; cache field is hit|miss' },
          '400': errorResponse,
          '429': errorResponse,
        },
      },
    },
    '/api/v1/intersections': {
      get: {
        summary: 'List intersections with approaches (seeded demo junctions are flagged isDemo)',
        responses: { '200': { description: 'Intersections' }, '503': errorResponse },
      },
    },
    '/api/v1/intersections/{id}': {
      get: {
        summary: 'One intersection',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Intersection' }, '404': errorResponse, '503': errorResponse },
      },
    },
    '/api/v1/detection-runs': {
      get: {
        summary: 'Recent YOLO detection runs',
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } }],
        responses: { '200': { description: 'Runs' }, '503': errorResponse },
      },
      post: {
        summary: 'Persist one approach detection result from the browser detector',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/DetectionRun' } },
          },
        },
        responses: { '201': { description: 'Created run' }, '400': errorResponse, '503': errorResponse },
      },
    },
    '/api/v1/traffic-records/import': {
      post: {
        summary: 'Import traffic records; invalidates analytics cache',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['records'],
                properties: {
                  source: { type: 'string', enum: ['demo', 'upload', 'sensor', 'manual'] },
                  records: { type: 'array', items: { $ref: '#/components/schemas/TrafficRecord' } },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'Inserted count' }, '400': errorResponse, '503': errorResponse },
      },
    },
    '/api/v1/ai/vision-estimate': {
      post: {
        summary: 'Optional Gemini density opinion (never feeds timing); 503 without key',
        responses: { '200': { description: 'Estimates by approach' }, '503': errorResponse },
      },
    },
    '/api/v1/ai/explain': {
      post: {
        summary: 'Natural-language explanation; local template without Gemini key',
        responses: { '200': { description: 'Explanation with source label' } },
      },
    },
    '/api/v1/auth/login': { post: { summary: 'Login (bcrypt + JWT access, refresh cookie)', security: [], responses: { '200': { description: 'Access token + user' }, '401': errorResponse } } },
    '/api/v1/auth/refresh': { post: { summary: 'Rotate refresh token (reuse revokes family)', security: [], responses: { '200': { description: 'New access token' }, '401': errorResponse } } },
    '/api/v1/auth/logout': { post: { summary: 'Logout, revoke refresh family', security: [], responses: { '200': { description: 'OK' } } } },
    '/api/v1/auth/me': { get: { summary: 'Current user (DB-loaded role)', responses: { '200': { description: 'User' } } } },
    '/api/v1/incidents': { get: { summary: 'List incidents', responses: { '200': { description: 'Incidents' } } } },
    '/api/v1/incidents/evaluate': { post: { summary: 'Auto-create incidents from severe congestion / V/C threshold', responses: { '200': { description: 'Created/skipped counts' } } } },
    '/api/v1/incidents/{id}/transition': { post: { summary: 'Lifecycle transition (state machine enforced)', responses: { '200': { description: 'Incident' }, '409': errorResponse } } },
    '/api/v1/incidents/{id}/assign': { post: { summary: 'Assign incident (engineer/admin)', responses: { '200': { description: 'Incident' }, '403': errorResponse } } },
    '/api/v1/incidents/{id}/comments': { post: { summary: 'Add incident comment', responses: { '201': { description: 'Event' } } } },
    '/api/v1/recommendations': {
      get: { summary: 'List signal-change recommendations', responses: { '200': { description: 'Recommendations' } } },
      post: { summary: 'Create draft (engineer/admin)', responses: { '201': { description: 'Draft' }, '403': errorResponse } },
    },
    '/api/v1/recommendations/{id}/submit': { post: { summary: 'Draft -> Pending Approval', responses: { '200': { description: 'Recommendation' } } } },
    '/api/v1/recommendations/{id}/approve': { post: { summary: 'Approve (engineer/admin, never own draft)', responses: { '200': { description: 'Approved' }, '403': errorResponse } } },
    '/api/v1/recommendations/{id}/reject': { post: { summary: 'Reject (engineer/admin, never own draft)', responses: { '200': { description: 'Rejected' }, '403': errorResponse } } },
    '/api/v1/recommendations/{id}/apply': { post: { summary: 'Apply approved change, write timing plan + audit', responses: { '200': { description: 'Applied' }, '409': errorResponse } } },
    '/api/v1/notifications': { get: { summary: 'My notifications', responses: { '200': { description: 'Notifications + unread count' } } } },
    '/api/v1/audit-log': { get: { summary: 'Audit log (admin only, filterable)', responses: { '200': { description: 'Entries' }, '403': errorResponse } } },
    '/api/v1/users': {
      get: { summary: 'List users (admin)', responses: { '200': { description: 'Users' }, '403': errorResponse } },
      post: { summary: 'Create user (admin)', responses: { '201': { description: 'User' }, '403': errorResponse } },
    },
    '/api/v1/config': {
      get: { summary: 'System config (incident V/C threshold)', responses: { '200': { description: 'Config' } } },
      patch: { summary: 'Update config (admin, audited)', responses: { '200': { description: 'Config' }, '403': errorResponse } },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      TrafficRecord: {
        type: 'object',
        required: ['timestamp', 'intersection_id', 'approach', 'vehicles_per_minute', 'lanes'],
        properties: {
          timestamp: { type: 'string', example: '08:30' },
          intersection_id: { type: 'string', example: 'HYD-INT-01' },
          approach: { type: 'string', enum: ['North', 'South', 'East', 'West'] },
          vehicles_per_minute: { type: 'number' },
          lanes: { type: 'integer' },
          speed_limit: { type: 'number' },
          left_turn_ratio: { type: 'number' },
          straight_ratio: { type: 'number' },
          right_turn_ratio: { type: 'number' },
          incident: { type: 'string' },
        },
      },
      DetectionRun: {
        type: 'object',
        required: ['approach', 'executionProvider', 'confidenceThreshold', 'lanes', 'counts', 'totalVehicles', 'pce', 'density', 'greenTimeSec', 'inferenceMs'],
        properties: {
          intersectionId: { type: 'string', example: 'HYD-INT-01' },
          approach: { type: 'string', enum: ['north', 'south', 'east', 'west'] },
          modelName: { type: 'string', example: 'yolo11n' },
          executionProvider: { type: 'string', enum: ['webgpu', 'wasm'] },
          confidenceThreshold: { type: 'number', example: 0.35 },
          lanes: { type: 'integer' },
          counts: { type: 'object', additionalProperties: { type: 'integer' } },
          totalVehicles: { type: 'integer' },
          pce: { type: 'number' },
          density: { type: 'number' },
          greenTimeSec: { type: 'integer' },
          inferenceMs: { type: 'number' },
          imageName: { type: 'string' },
        },
      },
    },
  },
} as const;
