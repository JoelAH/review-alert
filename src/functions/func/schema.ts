export default {
    type: "object",
    properties: {
      body: {
        type: "object",
        properties: {
          name: { type: 'string', minLength: 3 },
          sex: { type: 'string' },
          dob: { type: 'string' },
          about: { type: 'string' },
          pics: {
            type: 'array',
            items: {
              type: 'string'
            }
          },
          social: {
            type: 'object',
            properties: {
              facebook: { type: 'string' },
              twitter: { type: 'string' },
              instagram: { type: 'string' },
              tiktok: { type: 'string' },
              linkedin: { type: 'string' }
            },
            additionalProperties: false
          },
          location: {
            type: 'object',
            properties: {
              longitude: { type: 'number' },
              latitude: { type: 'number' },
              locality: { type: 'string' },
              administrativeArea: { type: 'string' },
              country: { type: 'string' }
            },
            additionalProperties: false
          }
        },
        additionalProperties: false,
        required: ['name', 'sex', 'dob', 'about', 'pics', 'social', 'location']
      }
    }
  } as const;
  