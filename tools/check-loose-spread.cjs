// 检查所有 [...x] / f(...x)：展开对象必须是数组、元组或类型化数组。
// Cocos 构建用宽松模式编译，展开一律按数组拼接（[].concat(x)），Map / Set / 迭代器会变成单个元素，
// 而 node 测试用的 esbuild 不会出这个问题，所以单独检查。请改用 Array.from(x)。
const ts = require(process.cwd() + '/node_modules/typescript')
const path = require('path')
const cfgPath = ts.findConfigFile(process.cwd(), ts.sys.fileExists, 'tsconfig.json')
const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, path.dirname(cfgPath))
const program = ts.createProgram(cfg.fileNames, cfg.options)
const checker = program.getTypeChecker()
let bad = 0
for (const sf of program.getSourceFiles()) {
  if (!sf.fileName.includes('/assets/scripts/')) continue
  const visit = node => {
    if (ts.isSpreadElement(node)) {
      const t = checker.getTypeAtLocation(node.expression)
      const ok = !!t.flags && (t.flags & ts.TypeFlags.Any) !== 0 || checker.isArrayType(t) || checker.isTupleType(t) || (t.isUnion && t.isUnion() && t.types.every(x => checker.isArrayType(x) || checker.isTupleType(x)))
      const name = checker.typeToString(t)
      const arrayLike = /^(Int8|Uint8|Uint8Clamped|Int16|Uint16|Int32|Uint32|Float32|Float64)Array/.test(name) || /^readonly .*\[\]$/.test(name)
      if (!ok && !arrayLike) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
        console.log(path.relative(process.cwd(), sf.fileName) + ':' + (line + 1), '→', name, '|', node.getText().slice(0, 80))
        bad++
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}
if (bad) { console.error(`FAIL 发现 ${bad} 处展开非数组（Cocos 宽松编译下会出错），请改用 Array.from`); process.exit(1) }
console.log('PASS loose-spread check: 没有展开 Map / Set / 迭代器')
