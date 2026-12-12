#!/usr/bin/env node
// Prints the outline of a large JavaScript or CSS file with line ranges, so that the part
// a task needs can be opened directly instead of paging through the file.
//
//   node scripts/outline.cjs <file> [--grep <regex>] [--min <lines>] [--depth <n>] [--rules]
//
// JavaScript: functions, classes and their members, object literals and the functions nested
// in them. CSS: the sections its banner comments start; --rules or --grep lists the rules.
const fs = require('node:fs');
const path = require('node:path');

const FUNCTIONS = new Set(['FunctionExpression', 'ArrowFunctionExpression']);

function parseJs(source) {
    let parser;
    try {
        parser = require('espree');
    } catch {
        parser = require('acorn');
    }
    let lastError;
    for (const sourceType of ['module', 'script']) {
        try {
            return parser.parse(source, { ecmaVersion: 'latest', sourceType, loc: true, range: true });
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

function outlineJs(source) {
    const ast = parseJs(source);
    const text = node => source.slice(node.range[0], node.range[1]);
    const short = (value, limit = 48) => {
        const flat = value.replace(/\s+/g, ' ');
        return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
    };
    const params = fn => `(${short(fn.params.map(text).join(', '))})`;
    const keyName = (node, computed) => (computed ? `[${short(text(node), 30)}]` : short(text(node), 40));
    const entry = (node, label, children = [], always = false) => ({
        start: node.loc.start.line, end: node.loc.end.line, label, children, always,
    });
    const fnPrefix = fn => (fn.async ? 'async ' : '') + (fn.generator ? '*' : '');

    const isIife = call => call.type === 'CallExpression'
        && (FUNCTIONS.has(call.callee.type)
            || (call.callee.type === 'MemberExpression' && FUNCTIONS.has(call.callee.object.type)
                && ['call', 'apply'].includes(call.callee.property.name)));

    function fromValue(node, value, label, always) {
        if (!value) return null;
        if (FUNCTIONS.has(value.type)) {
            return entry(node, `${fnPrefix(value)}${label}${params(value)}`, fromFunction(value), always);
        }
        if (value.type === 'ClassExpression') return entry(node, `class ${label}`, fromClass(value), always);
        if (value.type === 'ObjectExpression') return entry(node, `${label} {…}`, fromObject(value), always);
        if (value.type === 'ArrayExpression') return entry(node, `${label} […]`, [], always);
        if (isIife(value)) {
            const fn = FUNCTIONS.has(value.callee.type) ? value.callee : value.callee.object;
            return entry(node, `${label} = (IIFE)`, fromFunction(fn), always);
        }
        if (value.type === 'CallExpression' || value.type === 'NewExpression') {
            const children = value.arguments.filter(arg => FUNCTIONS.has(arg.type)).flatMap(fromFunction);
            return entry(node, `${label} = ${short(text(value.callee), 30)}(…)`, children, always);
        }
        return entry(node, label, [], always);
    }

    function fromFunction(fn) {
        return fn.body.type === 'BlockStatement' ? fromStatements(fn.body.body, false) : [];
    }

    function fromClass(cls) {
        return cls.body.body.map(member => {
            if (member.type === 'MethodDefinition') {
                const prefix = (member.static ? 'static ' : '')
                    + (member.kind === 'get' || member.kind === 'set' ? `${member.kind} ` : '')
                    + fnPrefix(member.value);
                return entry(member, `${prefix}${keyName(member.key, member.computed)}${params(member.value)}`,
                    fromFunction(member.value), true);
            }
            if (member.type === 'PropertyDefinition') {
                const label = (member.static ? 'static ' : '') + keyName(member.key, member.computed);
                return fromValue(member, member.value, label, false) || entry(member, label);
            }
            if (member.type === 'StaticBlock') return entry(member, 'static {…}', fromStatements(member.body, false));
            return null;
        }).filter(Boolean);
    }

    function fromObject(object) {
        return object.properties.map(property => {
            if (property.type !== 'Property') return null;
            const label = keyName(property.key, property.computed);
            if (FUNCTIONS.has(property.value.type)) {
                const kind = property.kind === 'get' || property.kind === 'set' ? `${property.kind} ` : '';
                return entry(property, `${kind}${fnPrefix(property.value)}${label}${params(property.value)}`,
                    fromFunction(property.value));
            }
            return fromValue(property, property.value, label, false);
        }).filter(Boolean);
    }

    function fromStatements(statements, top) {
        const out = [];
        for (const statement of statements) out.push(...fromStatement(statement, top));
        return out;
    }

    function fromStatement(node, top, exported = '') {
        switch (node.type) {
            case 'FunctionDeclaration':
                return [entry(node, `${exported}${fnPrefix(node)}function ${node.id?.name ?? '(default)'}${params(node)}`,
                    fromFunction(node), top)];
            case 'ClassDeclaration':
                return [entry(node, `${exported}class ${node.id?.name ?? '(default)'}`, fromClass(node), top)];
            case 'VariableDeclaration':
                return node.declarations.map(declarator => {
                    const label = `${exported}${node.kind} ${short(text(declarator.id), 40)}`;
                    const single = node.declarations.length === 1 ? node : declarator;
                    return fromValue(single, declarator.init, label, false) || entry(single, label);
                });
            case 'ExportNamedDeclaration':
            case 'ExportDefaultDeclaration': {
                const prefix = node.type === 'ExportDefaultDeclaration' ? 'export default ' : 'export ';
                if (!node.declaration) return [];
                if (/Declaration$/.test(node.declaration.type)) return fromStatement(node.declaration, top, prefix);
                const made = fromValue(node, node.declaration, prefix.trim(), top);
                return made ? [made] : [];
            }
            case 'ExpressionStatement': {
                let expression = node.expression;
                if (expression.type === 'UnaryExpression') expression = expression.argument;
                if (isIife(expression)) {
                    const fn = FUNCTIONS.has(expression.callee.type) ? expression.callee : expression.callee.object;
                    return [entry(node, '(IIFE)', fromFunction(fn), top)];
                }
                if (expression.type === 'AssignmentExpression') {
                    const made = fromValue(node, expression.right, short(text(expression.left), 50), false);
                    return made && (made.children.length || FUNCTIONS.has(expression.right.type)
                        || ['ClassExpression', 'ObjectExpression'].includes(expression.right.type)) ? [made] : [];
                }
                if (expression.type === 'CallExpression') {
                    const callbacks = expression.arguments.filter(arg => FUNCTIONS.has(arg.type));
                    if (!callbacks.length) return [];
                    const first = expression.arguments[0];
                    const hint = first && first.type === 'Literal' ? short(text(first), 30) : '…';
                    return [entry(node, `${short(text(expression.callee), 40)}(${hint})`,
                        callbacks.flatMap(fromFunction))];
                }
                return [];
            }
            case 'BlockStatement':
                return fromStatements(node.body, false);
            case 'IfStatement':
                return [node.consequent, node.alternate].filter(Boolean).flatMap(part => fromStatement(part, false));
            case 'TryStatement':
                return [node.block, node.handler?.body, node.finalizer].filter(Boolean)
                    .flatMap(part => fromStatement(part, false));
            case 'ForStatement': case 'ForInStatement': case 'ForOfStatement':
            case 'WhileStatement': case 'DoWhileStatement': case 'LabeledStatement':
                return fromStatement(node.body, false);
            case 'SwitchStatement':
                return node.cases.flatMap(item => fromStatements(item.consequent, false));
            default:
                return [];
        }
    }

    return fromStatements(ast.body, true);
}

function outlineCss(source) {
    const sections = [];
    const rules = [];
    const stack = [];
    let line = 1;
    let prelude = '';
    let preludeLine = 0;
    let lineHasCode = false;
    const flat = value => value.replace(/\s+/g, ' ').trim();
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i];
        if (char === '\n') { line += 1; lineHasCode = false; continue; }
        if (char === '/' && source[i + 1] === '*') {
            const end = source.indexOf('*/', i + 2);
            const stop = end < 0 ? source.length : end + 2;
            const body = source.slice(i + 2, end < 0 ? source.length : end);
            if (!stack.length && !lineHasCode && !flat(prelude)) {
                const title = flat(body.split('\n').find(part => /[\p{L}\p{N}]/u.test(part)) || '')
                    .replace(/^[*=\-\s]+|[*=\-\s]+$/g, '');
                if (title) sections.push({ start: line, end: line, label: `/* ${title.slice(0, 90)} */`, children: [] });
            }
            line += source.slice(i, stop).split('\n').length - 1;
            i = stop - 1;
            continue;
        }
        if (char === '"' || char === "'") {
            let j = i + 1;
            while (j < source.length && source[j] !== char) { if (source[j] === '\\') j += 1; if (source[j] === '\n') line += 1; j += 1; }
            prelude += source.slice(i, j + 1);
            i = j;
            lineHasCode = true;
            continue;
        }
        if (!/\s/.test(char)) lineHasCode = true;
        if (char === '{') {
            const label = flat(prelude);
            const rule = { start: preludeLine || line, end: line, label: label.slice(0, 110), children: [], depth: stack.length };
            const parent = stack[stack.length - 1];
            if (!parent) rules.push(rule);
            else if (parent.label.startsWith('@')) parent.children.push(rule);
            stack.push(rule);
            prelude = '';
            preludeLine = 0;
            continue;
        }
        if (char === '}') {
            const rule = stack.pop();
            if (rule) rule.end = line;
            prelude = '';
            preludeLine = 0;
            continue;
        }
        if (char === ';') { prelude = ''; preludeLine = 0; continue; }
        if (!preludeLine && !/\s/.test(char)) preludeLine = line;
        prelude += char;
    }
    if (!sections.length) return rules;
    const total = source.endsWith('\n') ? line - 1 : line;
    const head = rules.filter(rule => rule.start < sections[0].start);
    sections.forEach((section, index) => {
        section.end = index + 1 < sections.length ? sections[index + 1].start - 1 : total;
        section.children = rules.filter(rule => rule.start >= section.start && rule.start <= section.end);
        section.count = section.children.length;
        section.always = true;
    });
    return [...head, ...sections];
}

function filterOutline(entries, { grep, min = 4, depth = Infinity, rules = true }, level = 0) {
    const out = [];
    for (const item of entries) {
        const matched = grep ? grep.test(item.label) : false;
        const inner = matched
            ? filterOutline(item.children, { min, depth, rules }, level + 1)
            : filterOutline(item.children, { grep, min, depth, rules }, level + 1);
        const longEnough = item.always || level === 0 || item.end - item.start + 1 >= min;
        const keep = grep ? matched || inner.length > 0 : longEnough && level <= depth;
        if (!keep) continue;
        const children = level + 1 > depth && !grep ? [] : inner;
        out.push({ ...item, children: item.count !== undefined && !rules && !grep ? [] : children });
    }
    return out;
}

function formatOutline(entries, width, level = 0) {
    const lines = [];
    for (const item of entries) {
        const range = item.start === item.end ? String(item.start) : `${item.start}-${item.end}`;
        const count = item.count !== undefined ? `  (${item.count} rules)` : '';
        lines.push(`${range.padStart(width)}  ${'  '.repeat(level)}${item.label}${count}`);
        lines.push(...formatOutline(item.children, width, level + 1));
    }
    return lines;
}

function outlineFile(file, options = {}) {
    const source = fs.readFileSync(file, 'utf8');
    const total = source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
    const css = /\.css$/i.test(file);
    const entries = css ? outlineCss(source) : outlineJs(source);
    const shown = filterOutline(entries, { rules: Boolean(options.rules), ...options });
    const width = String(total).length * 2 + 1;
    return [`${file.replace(/\\/g, '/')} — ${total} lines`, ...formatOutline(shown, width)].join('\n');
}

function main(argv) {
    const options = {};
    let file;
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--grep') options.grep = new RegExp(argv[++i], 'i');
        else if (arg === '--min') options.min = Number(argv[++i]);
        else if (arg === '--depth') options.depth = Number(argv[++i]);
        else if (arg === '--rules') options.rules = true;
        else if (!file) file = arg;
    }
    if (!file) {
        console.error('Usage: node scripts/outline.cjs <file.js|file.css> [--grep <regex>] [--min <lines>] [--depth <n>] [--rules]');
        return 2;
    }
    console.log(outlineFile(path.normalize(file), options));
    return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { outlineJs, outlineCss, filterOutline, formatOutline, outlineFile };
