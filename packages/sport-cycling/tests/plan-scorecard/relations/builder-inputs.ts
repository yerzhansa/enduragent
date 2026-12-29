import { fileURLToPath } from "node:url";
import * as ts from "typescript";

export type BuilderInputs = ReadonlyMap<string, readonly string[]>;

export const BUILD_INPUT_FILE = fileURLToPath(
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

const isObject = (type: ts.Type) =>
  (type.flags & ts.TypeFlags.Object) !== 0 || type.isIntersection();

function inputReader(checker: ts.TypeChecker, at: ts.Node) {
  const found = new Map<string, readonly string[]>();

  const add = (path: string, choices: readonly string[]) =>
    found.set(path, [...new Set([...(found.get(path) ?? []), ...choices])].sort());

  function fieldType(object: ts.Type, name: string): ts.Type {
    const field = checker.getPropertyOfType(object, name);
    if (field === undefined) throw new Error(`There is no field ${name}.`);
    return checker.getTypeOfSymbolAtLocation(field, at);
  }

  function variantName(object: ts.Type, names: readonly string[]): string {
    const label = ["kind", "mode"].find((name) => names.includes(name));
    if (label === undefined) throw new Error("A choice between objects needs a kind or a mode.");
    return choicesOf(fieldType(object, label)).sort().join("|");
  }

  function readFields(objects: readonly ts.Type[], path: string): void {
    const namesIn = objects.map((object) =>
      checker.getPropertiesOfType(object).map(({ name }) => name),
    );
    const inAll = (name: string) => namesIn.every((names) => names.includes(name));
    const owner = path.endsWith("[]") ? path.slice(0, -2) : path;
    objects.forEach((object, index) => {
      for (const name of namesIn[index]) {
        const shared = path === "" ? name : `${path}.${name}`;
        read(
          fieldType(object, name),
          inAll(name) ? shared : `${owner}[${variantName(object, namesIn[index])}].${name}`,
        );
      }
    });
  }

  function read(type: ts.Type, path: string): void {
    const objects = membersOf(type).filter(isObject);
    const lists = objects.filter((member) => checker.isArrayLikeType(member));
    const fields = objects.filter((member) => !lists.includes(member));
    if (fields.length === 0) add(path, choicesOf(type));
    for (const list of lists) {
      const [element] = checker.getTypeArguments(list as ts.TypeReference);
      const elements = membersOf(element).filter(isObject);
      if (elements.length > 0) readFields(elements, `${path}[]`);
    }
    if (fields.length > 0) readFields(fields, path);
  }

  return { found, read };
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
  const { found, read } = inputReader(checker, declared);
  read(checker.getTypeAtLocation(declared), "");
  return found;
}
