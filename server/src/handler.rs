use rmpv::Value;
use serde::{Deserialize, Serialize};
use socketioxide::{
    ProtocolVersion, SocketIo, TransportType,
    extract::{AckSender, Data, SocketRef, State},
    socket::DisconnectReason,
};
use tracing::info;

use crate::state::GameState;
use crate::{
    user::{User, UserUpdate},
    utility::Point,
};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
enum MessageAuthorType {
    #[default]
    Server,
    User,
    // Other,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct ServerMessage {
    author_type: MessageAuthorType,
    author_name: Option<String>,
    content: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct ClientMessage {
    content: String,
}

#[derive(Deserialize, Debug)]
struct PlayerMove {
    x: i32,
    y: i32,
}

pub async fn on_connect(
    _io: SocketIo,
    socket: SocketRef,
    Data(data): Data<Value>,
    State(state): State<GameState>,
    transport: TransportType,
    protocol: ProtocolVersion,
) {
    info!(ns = socket.ns(), ?socket.id, ?data, "Socket connected");
    info!(?transport, ?protocol, "Details");

    // Add user to the HashMap when socket connects
    let player_name = format!("anon-{}", socket.id);
    state
        .add_user(
            socket.id.as_str(),
            User {
                name: player_name.clone(),
                position: Point(0, 128),
                ..Default::default()
            },
        )
        .await;

    // Send a welcome message
    socket
        .emit(
            "message",
            &ServerMessage {
                content: "Welcome to Aza's Tower!".to_string(),
                ..Default::default()
            },
        )
        .ok();

    // Handle receiving messages
    socket.on(
        "message",
        async |io: SocketIo,
               socket: SocketRef,
               Data::<ClientMessage>(message),
               State::<GameState>(state)| {
            let Some(content) = normalize_message(&message.content) else {
                return;
            };
            let user = state.get_user(socket.id.as_str()).await.unwrap();

            // Broadcast the message to all clients
            io.emit(
                "message",
                &ServerMessage {
                    author_type: MessageAuthorType::User,
                    author_name: Some(user.name),
                    content,
                },
            )
            .await
            .ok();
        },
    );

    // Handle pings with acknowledgement
    socket.on("ping", async |ack: AckSender| {
        ack.send("pong").ok();
    });

    // Handle player movement
    socket.on(
        "player:move",
        async |socket: SocketRef, Data::<PlayerMove>(data), State(state): State<GameState>| {
            info!(?data, "Received player:move");

            // Update the user with the new position
            state
                .update_user(
                    socket.id.as_str(),
                    UserUpdate {
                        position: Some(Point(data.x, data.y)),
                        ..Default::default()
                    },
                )
                .await;
        },
    );

    // Handle disconnects
    socket.on_disconnect(
        async |io: SocketIo,
               socket: SocketRef,
               reason: DisconnectReason,
               State(state): State<GameState>| {
            info!(?socket.id, ?reason, "Socket disconnected");
            let user = state.get_user(socket.id.as_str()).await;
            // Remove user from the HashMap when socket disconnects
            state.remove_user(socket.id.as_str()).await;
            if let Some(user) = user {
                io.emit(
                    "message",
                    &ServerMessage {
                        content: format!("{} left the server.", user.name),
                        ..Default::default()
                    },
                )
                .await
                .ok();
            }
        },
    );

    // The joining player already receives a welcome; notify everyone else.
    socket
        .broadcast()
        .emit(
            "message",
            &ServerMessage {
                content: format!("{player_name} joined the server."),
                ..Default::default()
            },
        )
        .await
        .ok();
}

fn normalize_message(content: &str) -> Option<String> {
    let trimmed = content.trim();
    if trimmed.is_empty() || content.chars().count() > 100 {
        return None;
    }
    Some(trimmed.to_owned())
}

#[cfg(test)]
mod tests {
    use super::normalize_message;
    #[test]
    fn validates_chat_content() {
        assert_eq!(normalize_message(" hello "), Some("hello".into()));
        assert_eq!(normalize_message(" \n\t "), None);
        assert_eq!(normalize_message(&"a".repeat(101)), None);
        assert_eq!(normalize_message(&"é".repeat(100)), Some("é".repeat(100)));
    }
}
