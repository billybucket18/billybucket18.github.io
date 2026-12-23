/*
 * ScratchConnect JavaScript-to-Scratch importer
 *
 * Version 2:
 * - Variable declarations
 * - Assignments
 * - Arithmetic expressions
 * - Variable references
 * - Parentheses
 * - Increment/decrement
 *
 * Produces native, editable Scratch blocks.
 * Imported JavaScript is never executed.
 */

import ScratchBlocks from 'scratch-blocks';

const IDENTIFIER = '[A-Za-z_$][A-Za-z0-9_$]*';

const DECLARATION = new RegExp(
    `^(let|var|const)\\s+(${IDENTIFIER})(?:\\s*=\\s*(.+))?$`
);

const ASSIGNMENT = new RegExp(
    `^(${IDENTIFIER})\\s*(\\+=|-=|\\*=|/=|=)\\s*(.+)$`
);

const INCREMENT = new RegExp(
    `^(${IDENTIFIER})(\\+\\+|--)$`
);

const escapeXML = value => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const makeId = () =>
    `jsimport_${Date.now()}_${Math.random().toString(36).slice(2)}`;


// --------------------------------------------------
// Expression tokenizer
// --------------------------------------------------

const tokenize = expression => {
    const tokens = [];
    let position = 0;

    while (position < expression.length) {
        const remaining = expression.slice(position);

        const whitespace = remaining.match(/^\s+/);

        if (whitespace) {
            position += whitespace[0].length;
        } else {
            const token = remaining.match(
                /^(?:([A-Za-z_$][A-Za-z0-9_$]*)|((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|([()+*/-]))/
            );

            if (!token) {
                throw new Error(
                    `Unexpected character at position ${position + 1}: ` +
                    remaining[0]
                );
            }

            if (token[1]) {
                tokens.push({type: 'identifier', value: token[1]});
            } else if (token[2]) {
                if (!Number.isFinite(Number(token[2]))) {
                    throw new Error('Number is too large');
                }

                tokens.push({type: 'number', value: token[2]});
            } else if (token[3]) {
                tokens.push({type: 'string', value: token[3]});
            } else {
                tokens.push({type: 'operator', value: token[4]});
            }

            position += token[0].length;
        }
    }

    tokens.push({type: 'end', value: ''});

    return tokens;
};


// --------------------------------------------------
// Expression parser
// --------------------------------------------------

const parseExpression = expression => {
    const tokens = tokenize(expression);
    let position = 0;

    const current = () => tokens[position];

    const consume = () => {
        const token = current();
        position++;
        return token;
    };

    const precedence = operator => {
        switch (operator) {
        case '+':
        case '-':
            return 1;
        case '*':
        case '/':
            return 2;
        default:
            return -1;
        }
    };

    const parsePrimary = () => {
        const token = consume();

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
                    throw new Error('Invalid string literal', {cause: error});
                }
            } else {
                value = token.value.slice(1, -1)
                    .replace(/\\'/g, "'")
                    .replace(/\\\\/g, '\\');
            }

            return {
                type: 'string',
                value
            };
        }

        if (token.type === 'identifier') {
            return {
                type: 'variable',
                name: token.value
            };
        }

        if (token.value === '(') {
            const expressionNode = parseBinary(0);

            if (current().value !== ')') {
                throw new Error('Missing closing parenthesis');
            }

            consume();
            return expressionNode;
        }

        if (token.value === '-') {
            return {
                type: 'binary',
                operator: '-',
                left: {
                    type: 'number',
                    value: '0'
                },
                right: parsePrimary()
            };
        }

        if (token.value === '+') {
            return parsePrimary();
        }

        throw new Error(`Unexpected token: ${token.value}`);
    };

    const parseBinary = minimumPrecedence => {
        let left = parsePrimary();

        while (true) {
            const token = current();
            const priority = precedence(token.value);

            if (priority < minimumPrecedence) {
                break;
            }

            consume();

            const right = parseBinary(priority + 1);

            left = {
                type: 'binary',
                operator: token.value,
                left,
                right
            };
        }

        return left;
    };

    const result = parseBinary(0);

    if (current().type !== 'end') {
        throw new Error(
            `Unexpected token: ${current().value}`
        );
    }

    return result;
};


// --------------------------------------------------
// Expression validation
// --------------------------------------------------

const validateExpression = (expression, variables) => {
    if (expression.type === 'variable') {
        if (!variables[expression.name]) {
            throw new Error(
                `Unknown variable "${expression.name}"`
            );
        }

        return;
    }

    if (expression.type === 'binary') {
        validateExpression(expression.left, variables);
        validateExpression(expression.right, variables);

        if (
            expression.left.type === 'string' ||
            expression.right.type === 'string'
        ) {
            throw new Error(
                'String arithmetic is not supported yet'
            );
        }
    }
};


// --------------------------------------------------
// Convert expression AST into Scratch XML
// --------------------------------------------------

const expressionToXML = (expression, variables) => {
    switch (expression.type) {
    case 'number':
        return `
            <shadow type="math_number">
                <field name="NUM">${escapeXML(expression.value)}</field>
            </shadow>
        `;

    case 'string':
        return `
            <shadow type="text">
                <field name="TEXT">${escapeXML(expression.value)}</field>
            </shadow>
        `;

    case 'variable': {
        const variable = variables[expression.name];

        return `
            <block type="data_variable">
                <field name="VARIABLE" id="${escapeXML(variable.id)}">${escapeXML(variable.name)}</field>
            </block>
        `;
    }

    case 'binary': {
        const operators = {
            '+': 'operator_add',
            '-': 'operator_subtract',
            '*': 'operator_multiply',
            '/': 'operator_divide'
        };

        const opcode = operators[expression.operator];

        if (!opcode) {
            throw new Error(
                `Unsupported operator: ${expression.operator}`
            );
        }

        return `
            <block type="${opcode}">
                <value name="NUM1">
                    ${expressionToXML(expression.left, variables)}
                </value>
                <value name="NUM2">
                    ${expressionToXML(expression.right, variables)}
                </value>
            </block>
        `;
    }

    default:
        throw new Error('Unknown expression type');
    }
};


// --------------------------------------------------
// Scratch assignment blocks
// --------------------------------------------------

const createSetBlock = (variable, expression, variables) => `
    <block type="data_setvariableto">
        <field name="VARIABLE" id="${escapeXML(variable.id)}">${escapeXML(variable.name)}</field>
        <value name="VALUE">
            ${expressionToXML(expression, variables)}
        </value>
    </block>
`;


// Connect blocks into a Scratch stack.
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


// --------------------------------------------------
// Statement parser
// --------------------------------------------------

const parseSource = source => {
    const statements = [];
    const lines = source.split(/\r?\n/);

    lines.forEach((line, index) => {
        const trimmed = line.trim();

        if (!trimmed || trimmed.startsWith('//')) {
            return;
        }

        trimmed.split(';').forEach(piece => {
            const text = piece.trim();

            if (text) {
                statements.push({
                    text,
                    line: index + 1
                });
            }
        });
    });

    return statements;
};


const convertStatement = (statement, variables) => {
    const code = statement.text;

    const declaration = code.match(DECLARATION);

    if (declaration) {
        const name = declaration[2];

        if (variables[name] && variables[name].declared) {
            throw new Error(
                `Variable "${name}" is already declared`
            );
        }

        if (!variables[name]) {
            variables[name] = {
                id: makeId(),
                name,
                declared: true,
                isNew: true
            };
        } else {
            variables[name].declared = true;
        }

        const expression = declaration[3] ?
            parseExpression(declaration[3]) :
            {type: 'number', value: '0'};

        validateExpression(expression, variables);

        return {
            type: 'set',
            name,
            expression,
            line: statement.line
        };
    }

    const assignment = code.match(ASSIGNMENT);

    if (assignment) {
        const name = assignment[1];
        const operator = assignment[2];

        if (!variables[name]) {
            throw new Error(
                `Unknown variable "${name}"`
            );
        }

        let expression = parseExpression(assignment[3]);

        if (operator !== '=') {
            const operatorMap = {
                '+=': '+',
                '-=': '-',
                '*=': '*',
                '/=': '/'
            };

            expression = {
                type: 'binary',
                operator: operatorMap[operator],
                left: {
                    type: 'variable',
                    name
                },
                right: expression
            };
        }

        validateExpression(expression, variables);

        return {
            type: 'set',
            name,
            expression,
            line: statement.line
        };
    }

    const increment = code.match(INCREMENT);

    if (increment) {
        const name = increment[1];

        if (!variables[name]) {
            throw new Error(
                `Unknown variable "${name}"`
            );
        }

        return {
            type: 'set',
            name,
            expression: {
                type: 'binary',
                operator: increment[2] === '++' ? '+' : '-',
                left: {
                    type: 'variable',
                    name
                },
                right: {
                    type: 'number',
                    value: '1'
                }
            },
            line: statement.line
        };
    }

    throw new Error(
        `Line ${statement.line}: Unsupported statement: ${code}`
    );
};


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

    const statements = parseSource(source);

    if (!statements.length) {
        throw new Error('No JavaScript statements found.');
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

    // Convert and validate before changing the workspace.
    const operations = statements.map(statement => {
        try {
            return convertStatement(statement, variables);
        } catch (error) {
            throw new Error(
                `Line ${statement.line}: ${error.message}`,
                {cause: error}
            );
        }
    });

    const blocks = operations.map(operation => {
        const variable = variables[operation.name];

        return createSetBlock(
            variable,
            operation.expression,
            variables
        );
    });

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
            ${connectBlocks(blocks)}
        </xml>
    `;

    const dom = ScratchBlocks.Xml.textToDom(xml);

    ScratchBlocks.Xml.domToWorkspace(dom, workspace);

    return {
        statements: operations.length,
        variables: newVariables.length
    };
};