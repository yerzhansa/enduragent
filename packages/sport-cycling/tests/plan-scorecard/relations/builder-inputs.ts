import { fileURLToPath } from "node:url";
import * as ts from "typescript";

export type BuilderInputs = ReadonlyMap<string, readonly string[]>;

const BUILD_INPUT_FILE = fileURLToPath(
  new URL("../../../src/creation-build-input.ts", import.meta.url),
);

function membersOf(type: ts.Type): readonly ts.Type[] {
  return (type.isUnion() ? type.types : [type]).filter(
    (member) => (member.flags & ts.TypeFlags.Undefined) === 0,
  );
}

function choicesOf(type: ts.Type): string[] {
  return membersOf(type).flatMap((member) =>
    member.isStringLiteral() || member.isNumberLiteral() ? [String(member.value)] : [],
  );
}

class InputReader {
  readonly found = new Map<string, readonly string[]>();

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly at: ts.Node,
  ) {}

  read(type: ts.Type, path: string): void {
    const objects = membersOf(type).filter(
      (member) => (member.flags & ts.TypeFlags.Object) !== 0 || member.isIntersection(),
    );
    if (objects.length === 0) {
      this.found.set(path, choicesOf(type).sort());
      return;
    }
    const lists = objects.filter((member) => this.checker.isArrayLikeType(member));
    for (const list of lists) {
      this.found.set(path, []);
      const [element] = this.checker.getTypeArguments(list as ts.TypeReference);
      if (membersOf(element).some((member) => (member.flags & ts.TypeFlags.Object) !== 0))
        this.readFields(membersOf(element), `${path}[]`);
    }
    if (lists.length === 0) this.readFields(objects, path);
  }

  private fieldType(object: ts.Type, name: string): ts.Type {
    const field = this.checker.getPropertyOfType(object, name);
    if (field === undefined) throw new Error(`There is no field ${name}.`);
    return this.checker.getTypeOfSymbolAtLocation(field, this.at);
  }

  private variantName(object: ts.Type, names: readonly string[]): string {
    const label = ["kind", "mode"].find((name) => names.includes(name));
    if (label === undefined) throw new Error("A choice between objects needs a kind or a mode.");
    return choicesOf(this.fieldType(object, label)).sort().join("|");
  }

  private readFields(objects: readonly ts.Type[], path: string): void {
    const namesIn = objects.map((object) =>
      this.checker.getPropertiesOfType(object).map(({ name }) => name),
    );
    const inAll = (name: string) => namesIn.every((names) => names.includes(name));
    const prefix = path === "" ? "" : `${path}.`;
    for (const name of new Set(namesIn.flat())) {
      if (!inAll(name)) continue;
      const types = objects.map((object) => this.fieldType(object, name));
      const [first] = types;
      if (types.every((type) => choicesOf(type).length > 0))
        this.found.set(`${prefix}${name}`, [...new Set(types.flatMap(choicesOf))].sort());
      else this.read(first, `${prefix}${name}`);
    }
    objects.forEach((object, index) => {
      for (const name of namesIn[index].filter((each) => !inAll(each))) {
        const variant = this.variantName(object, namesIn[index]);
        const owner = path.endsWith("[]") ? path.slice(0, -2) : path;
        this.read(this.fieldType(object, name), `${owner}[${variant}].${name}`);
      }
    });
  }
}

export function builderInputsIn(source?: string): BuilderInputs {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    types: [],
    lib: ["lib.es5.d.ts"],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) =>
    name === BUILD_INPUT_FILE && source !== undefined
      ? ts.createSourceFile(name, source, version, true)
      : readFile(name, version, ...rest);
  const program = ts.createProgram([BUILD_INPUT_FILE], options, host);
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(BUILD_INPUT_FILE);
  const declared = file?.statements.find(
    (statement) =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === "CreationBuildInput",
  );
  if (declared === undefined) throw new Error("The builder's input type was not found.");
  const reader = new InputReader(checker, declared);
  reader.read(checker.getTypeAtLocation(declared), "");
  return reader.found;
}
