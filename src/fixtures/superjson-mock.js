// Mock for superjson - provides basic JSON serialization/deserialization
// without the deep object type preservation that real superjson provides

function serialize(value) {
  return { json: JSON.stringify(value) };
}

function deserialize(parsed) {
  return JSON.parse(parsed.json);
}

module.exports = {
  default: {
    serialize,
    deserialize,
  },
};
