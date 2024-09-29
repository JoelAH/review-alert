export default {
    type: "object",
    properties: {
      body: {
        type: "array",
        items: {
          type: "string"
        },
        additionalProperties: false
      }
    }
  } as const;
  