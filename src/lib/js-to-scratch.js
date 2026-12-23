/*
 * ScratchConnect JavaScript importer
 *
 * Version 1: Variable declarations and assignments.
 *
 * Converts a restricted subset of JavaScript into
 * Scratch Blocks XML.
 *
 * Does not execute imported JavaScript.
 */

import ScratchBlocks from 'scratch-blocks';


const IDENTIFIER = '[A-Za-z_$][A-Za-z0-9_$]*';

const DECLARATION = new RegExp(
    `^(let|var|const)\\s+(${IDENTIFIER})(?:\\s*=\\s*(.+))?$`
);

const ASSIGNMENT = new RegExp(
    `^(${IDENTIFIER})\\s*(=|\\+=|-=)\\s*(.+)$`
);

const INCREMENT = new RegExp(
    `^(${IDENTIFIER})(\\+\\+|--)$`
);


// Escape values before inserting them into XML.
const escapeXML = value => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');


// Only accept simple numeric and string literals.
const parseLiteral = expression => {
    const text = expression.trim();

    // Numbers
    if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) {
        return text;
    }

    // Double-quoted strings
    if (/^"(?:[^"\\]|\\.)*"$/.test(text)) {
        try {
            const value = JSON.parse(text);

            if (typeof value === 'string') {
                return value;
            }
        } catch (error) {
            throw new Error(`Invalid string: ${text}`, {cause: error});
        }
    }

    // Simple single-quoted strings
    if (/^'(?:[^'\\]|\\['\\])*'$/.test(text)) {
        return text.slice(1, -1)
            .replace(/\\'/g, "'")
            .replace(/\\\\/g, '\\');
    }

    throw new Error(
        `Unsupported value: ${text}. ` +
        'Only literal numbers and strings are supported.'
    );
};


// Generate a unique identifier for new Scratch variables.
const makeId = () => {
    return `jsimport_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2)}`;
};


// Create a Scratch variable assignment block.
const createSetBlock = (name, id, value) => `
    <block type="data_setvariableto">
        <field name="VARIABLE" id="${escapeXML(id)}">${escapeXML(name)}</field>
        <value name="VALUE">
            <shadow type="text">
                <field name="TEXT">${escapeXML(value)}</field>
            </shadow>
        </value>
    </block>
`;


// Create a Scratch change-variable block.
const createChangeBlock = (name, id, value) => `
    <block type="data_changevariableby">
        <field name="VARIABLE" id="${escapeXML(id)}">${escapeXML(name)}</field>
        <value name="VALUE">
            <shadow type="math_number">
                <field name="NUM">${escapeXML(value)}</field>
            </shadow>
        </value>
    </block>
`;


// Connect blocks into a single Scratch stack.
const connectBlocks = blocks => {
    if (!blocks.length) {
        return '';
    }

    let result = blocks[blocks.length - 1];

    for (let i = blocks.length - 2; i >= 0; i--) {
        const position = result.lastIndexOf('</block>');

        // The next block must be inside the previous block.
        const current = blocks[i];
        const closing = current.lastIndexOf('</block>');

        result =
            current.slice(0, closing) +
            '<next>' +
            result +
            '</next>' +
            current.slice(closing);

        if (position < 0) {
            throw new Error('Invalid generated block');
        }
    }

    return result;
};


// Parse the supported subset before changing the workspace.
const parseSource = source => {
    const statements = [];
    const lines = source.split(/\r?\n/);

    lines.forEach((line, index) => {
        const trimmed = line.trim();

        if (!trimmed || trimmed.startsWith('//')) {
            return;
        }

        const pieces = trimmed.split(';');

        pieces.forEach(piece => {
            const statement = piece.trim();

            if (statement) {
                statements.push({
                    text: statement,
                    line: index + 1
                });
            }
        });
    });

    return statements;
};


const convertStatement = (statement, variables) => {
    const code = statement.text;

    // Variable declaration
    const declaration = code.match(DECLARATION);

    if (declaration) {
        const name = declaration[2];

        if (variables[name] && variables[name].declared) {
            throw new Error(
                `Line ${statement.line}: Variable "${name}" is already declared`
            );
        }

        const value = declaration[3] ?
            parseLiteral(declaration[3]) : '0';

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

        return {
            type: 'set',
            name,
            value
        };
    }

    // Regular assignment
    const assignment = code.match(ASSIGNMENT);

    if (assignment) {
        const name = assignment[1];
        const operator = assignment[2];

        if (!variables[name]) {
            throw new Error(
                `Line ${statement.line}: Unknown variable "${name}"`
            );
        }

        const value = parseLiteral(assignment[3]);

        if (operator === '+=') {
            if (isNaN(Number(value))) {
                throw new Error(
                    `Line ${statement.line}: += requires a number`
                );
            }

            return {
                type: 'change',
                name,
                value
            };
        }

        if (operator === '-=') {
            if (isNaN(Number(value))) {
                throw new Error(
                    `Line ${statement.line}: -= requires a number`
                );
            }

            return {
                type: 'change',
                name,
                value: String(-Number(value))
            };
        }

        return {
            type: 'set',
            name,
            value
        };
    }

    // Increment or decrement
    const increment = code.match(INCREMENT);

    if (increment) {
        const name = increment[1];

        if (!variables[name]) {
            throw new Error(
                `Line ${statement.line}: Unknown variable "${name}"`
            );
        }

        return {
            type: 'change',
            name,
            value: increment[2] === '++' ? '1' : '-1'
        };
    }

    throw new Error(
        `Line ${statement.line}: Unsupported statement: ${code}`
    );
};


// Public importer function.
export const importJavaScript = (source, vm) => {
    const target = vm.editingTarget;

    if (!target || target.isStage) {
        throw new Error('Select a sprite before importing JavaScript.');
    }

    const workspace = ScratchBlocks.getMainWorkspace();

    if (!workspace) {
        throw new Error('Scratch workspace is not available.');
    }

    const statements = parseSource(source);

    if (!statements.length) {
        throw new Error('No JavaScript statements found.');
    }

    const variables = {};

    // Reuse existing variables where possible.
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

    // Convert everything before modifying the workspace.
    const operations = statements.map(statement =>
        convertStatement(statement, variables)
    );

    const blocks = operations.map(operation => {
        const variable = variables[operation.name];

        if (operation.type === 'change') {
            return createChangeBlock(
                variable.name,
                variable.id,
                operation.value
            );
        }

        return createSetBlock(
            variable.name,
            variable.id,
            operation.value
        );
    });

    const variableXML = Object.values(variables)
        .filter(variable => variable.isNew)
        .map(variable => `
            <variable
                type=""
                id="${escapeXML(variable.id)}"
                islocal="true"
                iscloud="false"
            >${escapeXML(variable.name)}</variable>
        `)
        .join('');

    const scriptXML = connectBlocks(blocks);

    const xml = `
        <xml xmlns="http://www.w3.org/1999/xhtml">
            <variables>
                ${variableXML}
            </variables>
            ${scriptXML}
        </xml>
    `;

    const dom = ScratchBlocks.Xml.textToDom(xml);

    // Add the new blocks to the current sprite's workspace.
    ScratchBlocks.Xml.domToWorkspace(dom, workspace);

    return {
        statements: operations.length,
        variables: Object.values(variables)
            .filter(variable => variable.isNew).length
    };
};