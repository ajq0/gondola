import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import protobuf from "protobufjs";
import descriptor, { type IFileDescriptorProto } from "protobufjs/ext/descriptor/index.js";
import { listSpecs, specsRoot } from "./specs.ts";

// How messages turn into JSON: field names as in the .proto, 64-bit numbers
// and enums as strings, bytes as base64, and every field present, set or not.
const options: protoLoader.Options = { keepCase: true, longs: String, enums: String, bytes: String, defaults: true, oneofs: true };

export type GrpcRequest = { url: string; method: string; message?: unknown; metadata?: Record<string, string> };

type Target = { address: string; credentials: grpc.ChannelCredentials };

function targetOf(url: string): Target {
  const match = /^grpc(s?):\/\/([^/]+)\/?$/i.exec(url);
  if (!match) throw new Error(`A gRPC url is grpc://host:port or grpcs://host:port, not ${url}.`);
  const credentials = match[1] ? grpc.credentials.createSsl() : grpc.credentials.createInsecure();
  return { address: match[2], credentials };
}

// A package definition holds services and message types; only message types
// have a `format`.
const isService = (definition: protoLoader.AnyDefinition | undefined): definition is protoLoader.ServiceDefinition =>
  definition !== undefined && !("format" in definition);

// The definition of `service`, from the .proto files in specs/ or else from
// the server's reflection.
async function serviceDefinition(service: string, target: Target) {
  const files = (await listSpecs()).filter((file) => file.endsWith(".proto"));
  if (files.length) {
    const definitions = await protoLoader.load(files, { ...options, includeDirs: [specsRoot] });
    const definition = definitions[service];
    if (isService(definition)) return definition;
  }
  let definition: protoLoader.AnyDefinition | undefined;
  try {
    definition = (await reflectedDefinitions(target, service))[service];
  } catch (error) {
    throw new Error(`No .proto in specs/ defines ${service}, and asking the server failed: ${(error as Error).message}`);
  }
  if (!isService(definition)) throw new Error(`Neither specs/ nor the server knows ${service}.`);
  return definition;
}

// Calls a unary or server-streaming method and writes lines like an HTTP
// request, see api.ts: a {head} with status 200 and the response metadata as
// headers, then one {body} for a unary call or a {message} per response of a
// stream. Aborting `signal` cancels the call.
export async function callGrpc(
  request: GrpcRequest,
  fill: (text: string) => string,
  signal: AbortSignal,
  write: (line: object) => void,
) {
  const target = targetOf(fill(request.url));
  const [service, method] = String(request.method).replace(/^\//, "").split("/");
  if (!service || !method) throw new Error(`A gRPC method is "package.Service/Method", not ${request.method}.`);
  const definition = (await serviceDefinition(service, target))[method];
  if (!definition) throw new Error(`${service} has no method ${method}.`);
  if (definition.requestStream) throw new Error(`${method} takes a stream; only unary and server-streaming calls work so far.`);

  const metadata = new grpc.Metadata();
  for (const [key, value] of Object.entries(request.metadata ?? {})) metadata.add(key, fill(String(value)));
  const message = JSON.parse(fill(JSON.stringify(request.message ?? {})));
  const { path, requestSerialize, responseDeserialize } = definition;
  const client = new grpc.Client(target.address, target.credentials);
  let headed = false;
  const head = (headers: grpc.Metadata, stream: boolean) => {
    if (headed) return;
    headed = true;
    const flat = Object.fromEntries(Object.entries(headers.getMap()).map(([key, value]) => [key, String(value)]));
    write({ head: { status: 200, headers: flat, format: "json", stream } });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (error: grpc.ServiceError) => reject(new Error(`gRPC ${grpc.status[error.code]}: ${error.details}`));
      if (!definition.responseStream) {
        let headers = new grpc.Metadata();
        const call = client.makeUnaryRequest(path, requestSerialize, responseDeserialize, message, metadata, (error, response) => {
          if (error) return fail(error);
          head(headers, false);
          write({ body: response });
          resolve();
        });
        call.on("metadata", (received) => (headers = received));
        signal.addEventListener("abort", () => call.cancel());
        return;
      }
      const call = client.makeServerStreamRequest(path, requestSerialize, responseDeserialize, message, metadata);
      call.on("metadata", (received) => head(received, true));
      call.on("data", (data) => {
        head(new grpc.Metadata(), true);
        write({ message: { data } });
      });
      call.on("error", fail);
      call.on("end", resolve);
      signal.addEventListener("abort", () => call.cancel());
    });
  } finally {
    client.close();
  }
}

// Server reflection, v1alpha, which most servers offer. Bytes stay buffers
// here, since the file descriptors come as bytes.
const Reflection = grpc.makeGenericClientConstructor(
  protoLoader.loadSync(fileURLToPath(new URL("reflection.proto", import.meta.url)), { keepCase: true, oneofs: true })[
    "grpc.reflection.v1alpha.ServerReflection"
  ] as grpc.ServiceDefinition,
  "ServerReflection",
);

type ReflectionResponse = {
  file_descriptor_response?: { file_descriptor_proto: Buffer[] };
  list_services_response?: { service: { name: string }[] };
  error_response?: { error_message: string };
};

// Sends one reflection request and returns the first response.
function ask(target: Target, request: object): Promise<ReflectionResponse> {
  const client = new Reflection(target.address, target.credentials);
  return new Promise((resolve, reject) => {
    const call = client.ServerReflectionInfo(new grpc.Metadata(), { deadline: Date.now() + 10_000 });
    call.on("data", (response: ReflectionResponse) => {
      call.end();
      client.close();
      if (response.error_response) reject(new Error(response.error_response.error_message));
      else resolve(response);
    });
    call.on("error", (error: grpc.ServiceError) => {
      client.close();
      reject(new Error(`gRPC ${grpc.status[error.code]}: ${error.details}`));
    });
    call.write(request);
  });
}

// The file that declares `symbol` and the files it imports, as the server
// sends them: encoded FileDescriptorProtos.
async function reflectedFiles(target: Target, symbol: string) {
  const response = await ask(target, { file_containing_symbol: symbol });
  return response.file_descriptor_response?.file_descriptor_proto ?? [];
}

// A FileDescriptorSet is its files as field 1: each one is the tag 0x0a, its
// length as a varint, then its bytes.
const fileSet = (files: Buffer[]) => Buffer.concat(files.flatMap((file) => [Buffer.from([0x0a, ...varint(file.length)]), file]));

async function reflectedDefinitions(target: Target, symbol: string) {
  return protoLoader.loadFileDescriptorSetFromBuffer(fileSet(await reflectedFiles(target, symbol)), options);
}

async function serviceNames(target: Target) {
  const response = await ask(target, { list_services: "" });
  return (response.list_services_response?.service ?? [])
    .map((service) => service.name)
    .filter((name) => !name.startsWith("grpc.reflection."));
}

function varint(n: number) {
  const bytes: number[] = [];
  for (; n > 127; n >>>= 7) bytes.push((n & 127) | 128);
  bytes.push(n);
  return bytes;
}

// What the server at `url` says it serves, with each service's methods.
export async function reflect(url: string) {
  const target = targetOf(url);
  return Promise.all(
    (await serviceNames(target)).map(async (name) => {
      const definition = (await reflectedDefinitions(target, name))[name];
      const methods = isService(definition) ? Object.entries(definition) : [];
      return {
        name,
        methods: methods.map(([method, { requestStream, responseStream }]) => ({ name: method, requestStream, responseStream })),
      };
    }),
  );
}

// TypeScript for the editor: an interface per message and a type per enum of
// every gRPC method it can know, those in specs/ and, given `url`, those that
// server reports through reflection. GrpcRequest is then one GrpcCall per
// method, so `method` completes and `message` gets that method's request
// type. With none known, a GrpcRequest takes any method and message. Sources
// that fail add nothing; the call itself reports why.
export async function grpcDeclarations(url: string) {
  const lines: string[] = [];
  const methods: string[] = [];
  const specFiles = (await listSpecs()).filter((file) => file.endsWith(".proto"));
  if (specFiles.length) {
    // Parsed from text like proto-loader does, so maps are maps.
    const root = new protobuf.Root();
    root.resolvePath = (_origin, target) => join(specsRoot, target);
    await root
      .load(specFiles, { keepCase: true })
      .then(() => lines.push(...typeScript(root.resolveAll(), methods, "declare ")))
      .catch(() => {});
  }
  if (url) {
    // Built from the descriptors the server sends, like a call through
    // reflection, so maps are lists of { key, value }. Files that specs/
    // already has are left out.
    const target = targetOf(url);
    const files = new Map<string, Buffer>();
    try {
      for (const name of await serviceNames(target)) {
        for (const file of await reflectedFiles(target, name)) {
          const fileName = (descriptor.FileDescriptorProto.decode(file) as IFileDescriptorProto).name ?? "";
          if (!specFiles.includes(fileName)) files.set(fileName, file);
        }
      }
      // ext/descriptor adds fromDescriptor at runtime; its types don't say so.
      const Root = protobuf.Root as unknown as { fromDescriptor(set: Uint8Array): protobuf.Root };
      const root = Root.fromDescriptor(fileSet([...files.values()]));
      lines.push(...typeScript(root.resolveAll(), methods, "declare "));
    } catch {}
  }
  lines.push(`type GrpcRequest = ${methods.length ? methods.join(" | ") : "GrpcCall<string, unknown>"};`);
  return lines.join("\n") + "\n";
}

// 64-bit numbers go in as strings or numbers and bytes as base64.
const scalars: Record<string, string> = {
  double: "number",
  float: "number",
  int32: "number",
  uint32: "number",
  sint32: "number",
  fixed32: "number",
  sfixed32: "number",
  int64: "string | number",
  uint64: "string | number",
  sint64: "string | number",
  fixed64: "string | number",
  sfixed64: "string | number",
  bool: "boolean",
  string: "string",
  bytes: "string",
};

// Every field is optional, as in proto3. Methods that stream requests are left
// out, since calls can't send them.
function typeScript(namespace: protobuf.NamespaceBase, methods: string[], prefix = ""): string[] {
  const lines: string[] = [];
  for (const child of namespace.nestedArray) {
    if (child instanceof protobuf.Type) {
      lines.push(`${prefix}interface ${child.name} {`);
      for (const field of child.fieldsArray) lines.push(`  ${JSON.stringify(field.name)}?: ${fieldType(field)};`);
      lines.push("}");
    } else if (child instanceof protobuf.Enum) {
      lines.push(`${prefix}type ${child.name} = ${[...Object.keys(child.values).map((value) => JSON.stringify(value)), "number"].join(" | ")};`);
    } else if (child instanceof protobuf.Service) {
      for (const method of child.methodsArray) {
        if (method.requestStream) continue;
        const name = JSON.stringify(`${child.fullName.slice(1)}/${method.name}`);
        methods.push(`GrpcCall<${name}, ${method.resolvedRequestType!.fullName.slice(1)}>`);
      }
      continue;
    }
    if (!(child instanceof protobuf.Namespace)) continue;
    const inner = typeScript(child, methods);
    if (inner.length) lines.push(`${prefix}namespace ${child.name} {`, ...inner.map((line) => "  " + line), "}");
  }
  return lines;
}

function fieldType(field: protobuf.Field) {
  const type = field.resolvedType ? field.resolvedType.fullName.slice(1) : (scalars[field.type] ?? "unknown");
  if (field instanceof protobuf.MapField) return `Record<string, ${type}>`;
  return field.repeated ? `(${type})[]` : type;
}
