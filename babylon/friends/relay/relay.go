package main

import (
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"

	"github.com/pion/logging"
	"github.com/pion/transport/v5/vnet"
	"github.com/pion/turn/v5"
)

const relayIP = "192.0.2.1"

// TURN over TCP carries UDP allocations. RFC 6062 TCP relays are not part of this service.
// Do not use RelayAddressGeneratorStatic: vnet's TCP ListenConfig can open a host socket.
type packetRelays struct{ network *vnet.Net }

func (r packetRelays) Validate() error {
	if r.network == nil {
		return errors.New("missing seat network")
	}
	return nil
}

func (r packetRelays) AllocatePacketConn(cfg turn.AllocateListenerConfig) (net.PacketConn, net.Addr, error) {
	if cfg.Network != "udp4" {
		return nil, nil, errors.New("only IPv4 UDP allocations are available")
	}
	conn, err := r.network.ListenPacket("udp4", net.JoinHostPort(relayIP, strconv.Itoa(cfg.RequestedPort)))
	if err != nil {
		return nil, nil, err
	}
	return conn, conn.LocalAddr(), nil
}

func (packetRelays) AllocateListener(turn.AllocateListenerConfig) (net.Listener, net.Addr, error) {
	return nil, nil, errors.New("TCP allocations are unavailable")
}

func (packetRelays) AllocateConn(turn.AllocateConnConfig) (net.Conn, error) {
	return nil, errors.New("TCP dial-out is unavailable")
}

func serve(listener net.Listener, password string, stdin io.Reader, stdout io.Writer) error {
	logs := logging.NewDefaultLoggerFactory()
	router, err := vnet.NewRouter(&vnet.RouterConfig{CIDR: relayIP + "/32", LoggerFactory: logs})
	if err != nil {
		return err
	}
	network, err := vnet.NewNet(&vnet.NetConfig{StaticIPs: []string{relayIP}})
	if err != nil {
		return err
	}
	if err := router.AddNet(network); err != nil {
		return err
	}
	if err := router.Start(); err != nil {
		return err
	}
	defer router.Stop()

	const username, realm = "seat", "friends"
	key := turn.GenerateAuthKey(username, realm, password)
	allowedPeer := net.ParseIP(relayIP)
	server, err := turn.NewServer(turn.ServerConfig{
		Realm: realm, LoggerFactory: logs,
		AuthHandler: func(req *turn.RequestAttributes) (string, []byte, bool) {
			return username, key, req.Username == username && req.Realm == realm
		},
		ListenerConfigs: []turn.ListenerConfig{{
			Listener: listener, RelayAddressGenerator: packetRelays{network},
			PermissionHandler: func(_ net.Addr, peer net.IP) bool { return peer.Equal(allowedPeer) },
		}},
	})
	if err != nil {
		return err
	}
	defer server.Close()
	if _, err := fmt.Fprintln(stdout, "ready"); err != nil {
		return err
	}
	_, err = io.Copy(io.Discard, stdin)
	return err
}
