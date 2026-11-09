
export default {
  type: "object",
  required: ['body'],
  properties: {
    body: {
      type: "object",
      additionalProperties: false,
      properties: {
        ids: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          uniqueItems: true,
          items: {
            type: "string",
            pattern: '^[a-fA-F0-9]{24}$'
          },
        }
      },
      required: ['ids']
    }
  }
} as const;


