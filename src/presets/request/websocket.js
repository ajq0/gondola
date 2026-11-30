return /** @satisfies {HttpRequest} */ ({
  url: "wss://example.com/socket",
  headers: {},
  send: [{ type: "subscribe" }],
});
