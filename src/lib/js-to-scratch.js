/*
 * ScratchConnect JavaScript-to-Scratch importer
 *
 * Version 3
 *
 * Features:
 * - Variables and assignments
 * - Arithmetic expressions
 * - Variable references
 * - Parentheses
 * - Increment/decrement
 * - if / else if / else
 * - Nested conditions
 * - Comparison operators
 * - Logical operators
 *
 * Converts supported JavaScript into real Scratch blocks.
 *
 * Imported JavaScript is parsed, never executed.
 */

import ScratchBlocks from 'scratch-blocks';


// --------------------------------------------------
// Utilities
// --------------------------------------------------

const escapeXML = value => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const makeId = () =>
    `jsimport_${Date.now()}_${Math.random().toString(36).slice(2)}`;


// --------------------------------------------------
// JavaScript tokenizer
// --------------------------------------------------

const tokenize = source => {
    const tokens = [];
    let position = 0;
    let line = 1;

    const pattern = /^(?:([A-Za-z_$][A-Za-z0-9_$]*)|((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(===|!==|==|!=|<=|>=|&&|\|\||\+\+|--|\+=|-=|\*=|\/=|[=+\-*/<>!;(){}]))/;

    while (position < source.length) {
        const remaining = source.slice(position);

        const whitespace = remaining.match(/^\s+/);

        if (whitespace) {
            line += (whitespace[0].match(/\n/g) || []).length;
            position += whitespace[0].length;
            continue;
        }

        const comment = remaining.match(/^\/\/[^\n]*/);

        if (comment) {
            position += comment[0].length;
            continue;
        }

        const blockComment = remaining.match(/^\/\*[\s\S]*?\*\//);

        if (blockComment) {
            line += (blockComment[0].match(/\n/g) || []).length;
            position += blockComment[0].length;
            continue;
        }

        const match = remaining.match(pattern);

        if (!match) {
            throw new Error(
                `Line ${line}: Unexpected character "${remaining[0]}"`
            );
        }

        let type;
        let value;

        if (match[1]) {
            type = 'identifier';
            value = match[1];
        } else if (match[2]) {
            type = 'number';
            value = match[2];

            if (!Number.isFinite(Number(value))) {
                throw new Error(`Line ${line}: Number is too large`);
            }
        } else if (match[3]) {
            type = 'string';
            value = match[3];
        } else {
            type = 'symbol';
            value = match[4];
        }

        tokens.push({type, value, line});
        line += (match[0].match(/\n/g) || []).length;
        position += match[0].length;
    }

    tokens.push({type: 'end', value: '', line});

    return tokens;
};


// --------------------------------------------------
// JavaScript parser
// --------------------------------------------------

class Parser {
    constructor (source, variables) {
        this.tokens = tokenize(source);
        this.position = 0;
        this.variables = variables;
    }

    current () {
        return this.tokens[this.position];
    }

    consume () {
        const token = this.current();
        this.position++;
        return token;
    }

    match (value) {
        if (this.current().value === value) {
            this.consume();
            return true;
        }

        return false;
    }

    expect (value) {
        const token = this.current();

        if (!this.match(value)) {
            throw new Error(
                `Line ${token.line}: Expected "${value}", found "${token.value || 'end of file'}"`
            );
        }
    }

    error (message) {
        throw new Error(
            `Line ${this.current().line}: ${message}`
        );
    }

    expectIdentifier () {
        const token = this.current();

        if (token.type !== 'identifier') {
            this.error('Expected a variable name');
        }

        this.consume();
        return token.value;
    }

    getVariable (name) {
        const variable = this.variables[name];

        if (!variable) {
            this.error(`Unknown variable "${name}"`);
        }

        return variable;
    }

    // ----------------------------------------------
    // Expressions
    // ----------------------------------------------

    precedence (operator) {
        switch (operator) {
        case '||':
            return 1;

        case '&&':
            return 2;

        case '==':
        case '===':
        case '!=':
        case '!==':
            return 3;

        case '<':
        case '>':
        case '<=':
        case '>=':
            return 4;

        case '+':
        case '-':
            return 5;

        case '*':
        case '/':
            return 6;

        default:
            return -1;
        }
    }

    parsePrimary () {
        const token = this.consume();

        if (token.type === 'number') {
            return {
                type: 'number',
                value: token.value
            };
        }

        if (token.type === 'string') {
            let value;

            if (token.value.startsWith('"')) {
                try {
                    value = JSON.parse(token.value);
                } catch (error) {
                    throw new Error(
                        `Line ${token.line}: Invalid string`,
                        {cause: error}
                    );
                }
            } else {
                const inner = token.value.slice(1, -1);

                value = inner
                    .replace(/\\'/g, "'")
                    .replace(/\\\\/g, '\\');

                if (/\\/.test(value)) {
                    throw new Error(
                        `Line ${token.line}: Unsupported string escape`
                    );
                }
            }

            return {
                type: 'string',
                value
            };
        }

        if (token.type === 'identifier') {
            if (token.value === 'true' ||
                token.value === 'false') {
                return {
                    type: 'boolean',
                    value: token.value === 'true'
                };
            }

            this.getVariable(token.value);

            return {
                type: 'variable',
                name: token.value
            };
        }

        if (token.value === '(') {
            const expression = this.parseExpression(0);
            this.expect(')');
            return expression;
        }

        if (token.value === '-') {
            return {
                type: 'binary',
                operator: '-',
                left: {type: 'number', value: '0'},
                right: this.parseExpression(7)
            };
        }

        if (token.value === '+') {
            return this.parseExpression(7);
        }

        if (token.value === '!') {
            return {
                type: 'not',
                expression: this.parseExpression(7)
            };
        }

        throw new Error(
            `Line ${token.line}: Unexpected token "${token.value}"`
        );
    }

    parseExpression (minimumPrecedence = 0) {
        let left = this.parsePrimary();

        while (true) {
            const operator = this.current().value;
            const priority = this.precedence(operator);

            if (priority < minimumPrecedence) {
                break;
            }

            this.consume();

            const right = this.parseExpression(priority + 1);

            left = {
                type: 'binary',
                operator,
                left,
                right
            };
        }

        return left;
    }

    // ----------------------------------------------
    // Statements
    // ----------------------------------------------

    parseVariableDeclaration () {
        this.consume();

        const name = this.expectIdentifier();

        if (this.variables[name] &&
            this.variables[name].declared) {
            this.error(`Variable "${name}" is already declared`);
        }

        if (!this.variables[name]) {
            this.variables[name] = {
                id: makeId(),
                name,
                declared: true,
                isNew: true
            };
        } else {
            this.variables[name].declared = true;
        }

        let expression = {
            type: 'number',
            value: '0'
        };

        if (this.match('=')) {
            expression = this.parseExpression();
        }

        this.expect(';');

        return {
            type: 'set',
            name,
            expression
        };
    }

    parseAssignment () {
        const name = this.expectIdentifier();

        this.getVariable(name);

        const operator = this.consume().value;

        if (operator === '++' || operator === '--') {
            this.expect(';');

            return {
                type: 'set',
                name,
                expression: {
                    type: 'binary',
                    operator: operator === '++' ? '+' : '-',
                    left: {type: 'variable', name},
                    right: {type: 'number', value: '1'}
                }
            };
        }

        const supported = ['=', '+=', '-=', '*=', '/='];

        if (!supported.includes(operator)) {
            this.error(`Unsupported assignment operator "${operator}"`);
        }

        let expression = this.parseExpression();

        if (operator !== '=') {
            const operators = {
                '+=': '+',
                '-=': '-',
                '*=': '*',
                '/=': '/'
            };

            expression = {
                type: 'binary',
                operator: operators[operator],
                left: {type: 'variable', name},
                right: expression
            };
        }

        this.expect(';');

        return {
            type: 'set',
            name,
            expression
        };
    }

    parseBlock () {
        this.expect('{');

        const statements = [];

        while (this.current().value !== '}') {
            if (this.current().type === 'end') {
                this.error('Missing closing brace');
            }

            statements.push(this.parseStatement());
        }

        this.expect('}');

        return statements;
    }

    parseIf () {
        this.expect('if');
        this.expect('(');

        const condition = this.parseExpression();

        this.expect(')');

        const thenBranch = this.parseBlock();

        let elseBranch = null;

        if (this.match('else')) {
            if (this.current().value === 'if') {
                elseBranch = [this.parseIf()];
            } else {
                elseBranch = this.parseBlock();
            }
        }

return {
            type: 'if',
            condition,
            thenBranch,
            elseBranch
        };
    }

    parseStatement () {
        const token = this.current();

        if (['let', 'const', 'var'].includes(token.value)) {
            return this.parseVariableDeclaration();
        }

        if (token.value === 'if') {
            return this.parseIf();
        }

        if (token.type === 'identifier') {
            return this.parseAssignment();
        }

        this.error(`Unsupported statement "${token.value}"`);
    }

    parse () {
        const statements = [];

        while (this.current().type !== 'end') {
            statements.push(this.parseStatement());
        }

        return statements;
    }
}


// --------------------------------------------------
// Expression XML generation
// --------------------------------------------------

const expressionToXML = (expression, variables) => {
    const type = expression.type;

    if (type === 'number') {
        return `
            <shadow type="math_number">
                <field name="NUM">${escapeXML(expression.value)}</field>
            </shadow>
        `;
    }

    if (type === 'string') {
        return `
            <shadow type="text">
                <field name="TEXT">${escapeXML(expression.value)}</field>
            </shadow>
        `;
    }

    if (type === 'variable') {
        const variable = variables[expression.name];

        return `
            <block type="data_variable">
                <field name="VARIABLE" id="${escapeXML(variable.id)}">${escapeXML(variable.name)}</field>
            </block>
        `;
    }

    if (type === 'boolean') {
        return expression.value ?
            expressionToXML({
                type: 'binary',
                operator: '==',
                left: {type: 'number', value: '1'},
                right: {type: 'number', value: '1'}
            }, variables) :
            expressionToXML({
                type: 'binary',
                operator: '==',
                left: {type: 'number', value: '1'},
                right: {type: 'number', value: '0'}
            }, variables);
    }

    if (type === 'not') {
        return `
            <block type="operator_not">
                <value name="OPERAND">
                    ${expressionToXML(expression.expression, variables)}
                </value>
            </block>
        `;
    }

    if (type === 'binary') {
        const arithmetic = {
            '+': 'operator_add',
            '-': 'operator_subtract',
            '*': 'operator_multiply',
            '/': 'operator_divide'
        };

        const comparisons = {
            '>': 'operator_gt',
            '<': 'operator_lt',
            '==': 'operator_equals',
            '===': 'operator_equals'
        };

        const logical = {
            '&&': 'operator_and',
            '||': 'operator_or'
        };

        const operator = expression.operator;

        if (['!=', '!==', '>=', '<='].includes(operator)) {
            const inverted = {
                '!=': '==',
                '!==': '===',
                '>=': '<',
                '<=': '>'
            };

            return expressionToXML({
                type: 'not',
                expression: {
                    type: 'binary',
                    operator: inverted[operator],
                    left: expression.left,
                    right: expression.right
                }
            }, variables);
        }

        let opcode;
        let input1;
        let input2;

        if (arithmetic[operator]) {
            opcode = arithmetic[operator];
            input1 = 'NUM1';
            input2 = 'NUM2';
        } else if (comparisons[operator]) {
            opcode = comparisons[operator];
            input1 = 'OPERAND1';
            input2 = 'OPERAND2';
        } else if (logical[operator]) {
            opcode = logical[operator];
            input1 = 'OPERAND1';
            input2 = 'OPERAND2';
        } else {
            throw new Error(`Unsupported operator "${operator}"`);
        }

        return `
            <block type="${opcode}">
                <value name="${input1}">
                    ${expressionToXML(expression.left, variables)}
                </value>
                <value name="${input2}">
                    ${expressionToXML(expression.right, variables)}
                </value>
            </block>
        `;
    }

    throw new Error(`Unsupported expression type "${type}"`);
};


// --------------------------------------------------
// Condition validation
// --------------------------------------------------

const isBooleanExpression = expression => {
    if (expression.type === 'boolean' ||
        expression.type === 'not') {
        return true;
    }

    if (expression.type === 'binary') {
        return [
            '>', '<', '>=', '<=',
            '==', '===', '!=', '!==',
            '&&', '||'
        ].includes(expression.operator);
    }

    return false;
};

const validateStatements = statements => {
    statements.forEach(statement => {
        if (statement.type === 'if') {
            if (!isBooleanExpression(statement.condition)) {
                throw new Error(
                    'If conditions must contain a comparison or logical expression'
                );
            }

            validateStatements(statement.thenBranch);

            if (statement.elseBranch) {
                validateStatements(statement.elseBranch);
            }
        }
    });
};


// --------------------------------------------------
// Scratch statement XML
// --------------------------------------------------

const statementToXML = (statement, variables) => {
    if (statement.type === 'set') {
        const variable = variables[statement.name];

        return `
            <block type="data_setvariableto">
                <field name="VARIABLE" id="${escapeXML(variable.id)}">${escapeXML(variable.name)}</field>
                <value name="VALUE">
                    ${expressionToXML(statement.expression, variables)}
                </value>
            </block>
        `;
    }

    if (statement.type === 'if') {
        const hasElse = statement.elseBranch !== null;

        const opcode = hasElse ?
            'control_if_else' :
            'control_if';

        const elseXML = hasElse ? `
            <statement name="SUBSTACK2">
                ${statementsToXML(statement.elseBranch, variables)}
            </statement>
        ` : '';

        return `
            <block type="${opcode}">
                <value name="CONDITION">
                    ${expressionToXML(statement.condition, variables)}
                </value>
                <statement name="SUBSTACK">
                    ${statementsToXML(statement.thenBranch, variables)}
                </statement>
                ${elseXML}
            </block>
        `;
    }

    throw new Error(
        `Unsupported statement type "${statement.type}"`
    );
};


// --------------------------------------------------
// Connect statement blocks into a stack
// --------------------------------------------------

const connectBlocks = blocks => {
    if (!blocks.length) {
        return '';
    }

    let result = blocks[blocks.length - 1];

    for (let i = blocks.length - 2; i >= 0; i--) {
        const current = blocks[i];
        const closing = current.lastIndexOf('</block>');

        result =
            current.slice(0, closing) +
            '<next>' +
            result +
            '</next>' +
            current.slice(closing);
    }

    return result;
};


const statementsToXML = (statements, variables) =>
    connectBlocks(
        statements.map(statement =>
            statementToXML(statement, variables)
        )
    );


// --------------------------------------------------
// Main importer
// --------------------------------------------------

export const importJavaScript = (source, vm) => {
    const target = vm.editingTarget;

    if (!target || target.isStage) {
        throw new Error(
            'Please select a sprite before importing JavaScript.'
        );
    }

    const workspace = ScratchBlocks.getMainWorkspace();

    if (!workspace) {
        throw new Error('Scratch workspace is unavailable.');
    }

    const variables = {};

    // Reuse existing sprite variables.
    Object.values(target.variables).forEach(variable => {
        if (variable.type === '') {
            variables[variable.name] = {
                id: variable.id,
                name: variable.name,
                declared: false,
                isNew: false
            };
        }
    });

    // Parse and validate everything before modifying Scratch.
    const parser = new Parser(source, variables);
    const statements = parser.parse();

    if (!statements.length) {
        throw new Error('No JavaScript statements found.');
    }

    validateStatements(statements);

    const newVariables = Object.values(variables)
        .filter(variable => variable.isNew);

    const variableXML = newVariables.map(variable => `
        <variable
            type=""
            id="${escapeXML(variable.id)}"
            islocal="true"
            iscloud="false"
        >${escapeXML(variable.name)}</variable>
    `).join('');

    const xml = `
        <xml xmlns="http://www.w3.org/1999/xhtml">
            <variables>
                ${variableXML}
            </variables>
            ${statementsToXML(statements, variables)}
        </xml>
    `;

    const dom = ScratchBlocks.Xml.textToDom(xml);

    ScratchBlocks.Xml.domToWorkspace(dom, workspace);

    return {
        statements: statements.length,
        variables: newVariables.length
    };
};