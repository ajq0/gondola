// Turn on Pages: the code then runs once per page, with the previous reply as
// page, until it returns null.
if (page && page.body.next === null) return null;
return /** @satisfies {HttpRequest} */ ({
  url: "http://localhost:4663/api/demo/pages?page=" + (page ? page.body.next : 1),
});
