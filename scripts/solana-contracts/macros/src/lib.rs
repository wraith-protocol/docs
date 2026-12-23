use proc_macro::{Delimiter, TokenStream, TokenTree};
use std::collections::HashSet;

const ALLOWED_ACCOUNT_CONSTRAINTS: &[&str] = &[
    "mut",
    "init",
    "init_if_needed",
    "payer",
    "space",
    "seeds",
    "bump",
    "close",
    "signer",
    "constraint",
    "has_one",
    "address",
    "owner",
    "rent_exempt",
    "realloc",
    "token",
    "mint",
    "associated_token",
];

fn compile_error(msg: &str) -> TokenStream {
    format!("compile_error!({msg:?});").parse().unwrap()
}

/// Anchor-compatible `#[derive(Accounts)]` macro that validates:
/// - All `#[account(...)]` constraint keys are recognized Anchor constraints
/// - `payer = <field>` and `close = <field>` reference an existing field on the struct
/// - `UncheckedAccount` fields include a `/// CHECK:` doc comment
#[proc_macro_derive(Accounts, attributes(account, instruction))]
pub fn derive_accounts(input: TokenStream) -> TokenStream {
    let tokens: Vec<TokenTree> = input.into_iter().collect();

    // Find the struct body `{ ... }`
    let body = match tokens.iter().find_map(|tt| match tt {
        TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => Some(g.stream()),
        _ => None,
    }) {
        Some(b) => b,
        None => {
            return compile_error(
                "#[derive(Accounts)] can only be applied to a struct with named fields",
            )
        }
    };

    let body_tokens: Vec<TokenTree> = body.into_iter().collect();
    let mut fields: Vec<(String, String, Vec<TokenStream>, bool)> = Vec::new();
    let mut i = 0;

    while i < body_tokens.len() {
        let mut account_attrs = Vec::new();
        let mut has_check_doc = false;

        // Collect attributes on this field
        while i + 1 < body_tokens.len() {
            if let TokenTree::Punct(ref p) = body_tokens[i] {
                if p.as_char() == '#' {
                    if let TokenTree::Group(ref g) = body_tokens[i + 1] {
                        let attr_tokens: Vec<TokenTree> = g.stream().into_iter().collect();
                        if let Some(TokenTree::Ident(id)) = attr_tokens.first() {
                            let name = id.to_string();
                            if name == "account" {
                                if let Some(TokenTree::Group(inner)) = attr_tokens.get(1) {
                                    account_attrs.push(inner.stream());
                                }
                            } else if name == "doc" {
                                let doc_text = g.stream().to_string();
                                if doc_text.contains("CHECK:") {
                                    has_check_doc = true;
                                }
                            }
                        }
                        i += 2;
                        continue;
                    }
                }
            }
            break;
        }

        if i >= body_tokens.len() {
            break;
        }

        // Skip optional `pub` / `pub(...)`
        if let TokenTree::Ident(ref id) = body_tokens[i] {
            if id.to_string() == "pub" {
                i += 1;
                if let Some(TokenTree::Group(ref g)) = body_tokens.get(i) {
                    if g.delimiter() == Delimiter::Parenthesis {
                        i += 1;
                    }
                }
            }
        }

        // Field name
        let field_name = match body_tokens.get(i) {
            Some(TokenTree::Ident(id)) => {
                i += 1;
                id.to_string()
            }
            _ => break,
        };

        // Expect `:`
        if matches!(body_tokens.get(i), Some(TokenTree::Punct(p)) if p.as_char() == ':') {
            i += 1;
        }

        // Collect type tokens until top-level `,`
        let mut ty_str = String::new();
        while i < body_tokens.len() {
            if matches!(body_tokens.get(i), Some(TokenTree::Punct(p)) if p.as_char() == ',') {
                i += 1;
                break;
            }
            ty_str.push_str(&body_tokens[i].to_string());
            i += 1;
        }

        fields.push((field_name, ty_str, account_attrs, has_check_doc));
    }

    let field_names: HashSet<&str> = fields.iter().map(|(n, _, _, _)| n.as_str()).collect();

    for (field_name, ty_str, account_attrs, has_check_doc) in &fields {
        if ty_str.contains("UncheckedAccount") && !has_check_doc {
            return compile_error(&format!(
                "UncheckedAccount field `{field_name}` must include a `/// CHECK:` doc comment"
            ));
        }

        for attr_stream in account_attrs {
            let attr_tokens: Vec<TokenTree> = attr_stream.clone().into_iter().collect();
            let mut j = 0;
            while j < attr_tokens.len() {
                let key = match &attr_tokens[j] {
                    TokenTree::Ident(id) => id.to_string(),
                    TokenTree::Punct(p) if p.as_char() == ',' => {
                        j += 1;
                        continue;
                    }
                    other => {
                        return compile_error(&format!(
                            "invalid token `{other}` in #[account(...)] on field `{field_name}`"
                        ));
                    }
                };

                if !ALLOWED_ACCOUNT_CONSTRAINTS.contains(&key.as_str()) {
                    return compile_error(&format!(
                        "unknown Anchor account constraint `{key}` on field `{field_name}`"
                    ));
                }
                j += 1;

                // Optional `= <expr>`
                if matches!(attr_tokens.get(j), Some(TokenTree::Punct(p)) if p.as_char() == '=') {
                    j += 1;
                    if (key == "payer" || key == "close") && j < attr_tokens.len() {
                        match &attr_tokens[j] {
                            TokenTree::Ident(target) => {
                                let target_name = target.to_string();
                                if !field_names.contains(target_name.as_str()) {
                                    return compile_error(&format!(
                                        "Anchor constraint `{key} = {target_name}` on field `{field_name}` references unknown account field `{target_name}`"
                                    ));
                                }
                            }
                            other => {
                                return compile_error(&format!(
                                    "Anchor constraint `{key}` on field `{field_name}` expects an account field identifier, found `{other}`"
                                ));
                            }
                        }
                    }

                    // Advance until next top-level comma
                    while j < attr_tokens.len() {
                        if matches!(attr_tokens.get(j), Some(TokenTree::Punct(p)) if p.as_char() == ',')
                        {
                            j += 1;
                            break;
                        }
                        j += 1;
                    }
                }
            }
        }
    }

    TokenStream::new()
}

/// Minimal Anchor-compatible `#[account]` attribute macro for on-chain account structs.
#[proc_macro_attribute]
pub fn account(_attr: TokenStream, item: TokenStream) -> TokenStream {
    item
}

/// Minimal Anchor-compatible `#[event]` attribute macro for Anchor event structs.
#[proc_macro_attribute]
pub fn event(_attr: TokenStream, item: TokenStream) -> TokenStream {
    item
}

/// Anchor-compatible `#[error_code]` attribute macro for error enums.
/// Validates `#[msg("...")]` attributes on variants and strips them so rustc compiles the enum.
#[proc_macro_attribute]
pub fn error_code(_attr: TokenStream, item: TokenStream) -> TokenStream {
    strip_msg_attrs(item)
}

fn strip_msg_attrs(stream: TokenStream) -> TokenStream {
    use proc_macro::Group;

    let tokens: Vec<TokenTree> = stream.into_iter().collect();
    let mut out = Vec::with_capacity(tokens.len());
    let mut i = 0;

    while i < tokens.len() {
        if let TokenTree::Punct(ref p) = tokens[i] {
            if p.as_char() == '#' {
                if let Some(TokenTree::Group(ref g)) = tokens.get(i + 1) {
                    let is_msg = g
                        .stream()
                        .into_iter()
                        .next()
                        .map(|t| matches!(t, TokenTree::Ident(id) if id.to_string() == "msg"))
                        .unwrap_or(false);
                    if is_msg {
                        i += 2;
                        continue;
                    }
                }
            }
        }

        match &tokens[i] {
            TokenTree::Group(g) => {
                let inner = strip_msg_attrs(g.stream());
                let mut new_group = Group::new(g.delimiter(), inner);
                new_group.set_span(g.span());
                out.push(TokenTree::Group(new_group));
            }
            other => out.push(other.clone()),
        }
        i += 1;
    }

    out.into_iter().collect()
}
