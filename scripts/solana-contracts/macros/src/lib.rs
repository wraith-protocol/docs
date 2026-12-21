use proc_macro::TokenStream;

/// Minimal Anchor-compatible `#[derive(Accounts)]` macro for doc snippet compilation.
/// Accepts `#[account(...)]` helper attributes on struct fields.
#[proc_macro_derive(Accounts, attributes(account))]
pub fn derive_accounts(_input: TokenStream) -> TokenStream {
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

/// Minimal Anchor-compatible `#[error_code]` attribute macro for error enums.
/// Strips `#[msg("...")]` attributes on variants so standard rustc compiles the enum cleanly.
#[proc_macro_attribute]
pub fn error_code(_attr: TokenStream, item: TokenStream) -> TokenStream {
    strip_msg_attrs(item)
}

fn strip_msg_attrs(stream: TokenStream) -> TokenStream {
    use proc_macro::{Group, TokenTree};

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
