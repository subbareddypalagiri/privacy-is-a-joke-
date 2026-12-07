package com.fuf.sovereign;

import org.junit.Test;
import static org.junit.Assert.*;

public class DnsPacketUtilsTest {

    private byte[] buildSampleDnsQuery(String domain, int qType) {
        String[] labels = domain.split("\\.");
        int qnameLen = 1;
        for (String l : labels) qnameLen += 1 + l.length();
        byte[] dns = new byte[12 + qnameLen + 4];
        // Tx ID 0x1234
        dns[0] = 0x12;
        dns[1] = 0x34;
        // Standard query with RD=1
        dns[2] = 0x01;
        dns[3] = 0x00;
        // QDCOUNT = 1
        dns[5] = 0x01;

        int pos = 12;
        for (String label : labels) {
            dns[pos++] = (byte) label.length();
            for (char c : label.toCharArray()) {
                dns[pos++] = (byte) c;
            }
        }
        dns[pos++] = 0x00;
        dns[pos++] = (byte) ((qType >> 8) & 0xFF);
        dns[pos++] = (byte) (qType & 0xFF);
        dns[pos++] = 0x00;
        dns[pos] = 0x01; // IN
        return dns;
    }

    @Test
    public void testParseQuestionAndSinkholeA() {
        byte[] query = buildSampleDnsQuery("ads.doubleclick.net", DnsPacketUtils.QTYPE_A);
        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(query, 0, query.length);
        assertNotNull(q);
        assertEquals("ads.doubleclick.net", q.qName);
        assertEquals(DnsPacketUtils.QTYPE_A, q.qType);

        byte[] resp = DnsPacketUtils.buildSinkholeResponse(query, 0, query.length, q);
        // Same txId, QR=1, ANCOUNT=1, last 4 bytes = 0.0.0.0
        assertEquals(0x12, resp[0]);
        assertEquals(0x34, resp[1]);
        assertTrue((resp[2] & 0x80) != 0);
        assertEquals(1, resp[7]);
        int n = resp.length;
        assertEquals(0, resp[n - 4]);
        assertEquals(0, resp[n - 3]);
        assertEquals(0, resp[n - 2]);
        assertEquals(0, resp[n - 1]);
    }

    @Test
    public void testSinkholeAAAAAndHttps() {
        byte[] queryAAAA = buildSampleDnsQuery("pixel.facebook.com", DnsPacketUtils.QTYPE_AAAA);
        DnsPacketUtils.DnsQuestion qAAAA = DnsPacketUtils.parseQuestion(queryAAAA, 0, queryAAAA.length);
        assertNotNull(qAAAA);
        byte[] respAAAA = DnsPacketUtils.buildSinkholeResponse(queryAAAA, 0, queryAAAA.length, qAAAA);
        assertEquals(1, respAAAA[7]);
        assertEquals(queryAAAA.length + 28, respAAAA.length);

        byte[] queryHttps = buildSampleDnsQuery("pixel.facebook.com", DnsPacketUtils.QTYPE_HTTPS);
        DnsPacketUtils.DnsQuestion qHttps = DnsPacketUtils.parseQuestion(queryHttps, 0, queryHttps.length);
        assertNotNull(qHttps);
        byte[] respHttps = DnsPacketUtils.buildSinkholeResponse(queryHttps, 0, queryHttps.length, qHttps);
        assertEquals(0, respHttps[7]); // NODATA
        assertEquals(queryHttps.length, respHttps.length);
    }

    @Test
    public void testWrapUdpIPv4SwapsAddressesAndPorts() {
        byte[] dnsQuery = buildSampleDnsQuery("criteo.com", DnsPacketUtils.QTYPE_A);
        byte[] reqPkt = new byte[28 + dnsQuery.length];
        reqPkt[0] = 0x45;
        reqPkt[9] = 17;
        // Src IP 10.111.0.2
        reqPkt[12] = 10; reqPkt[13] = 111; reqPkt[14] = 0; reqPkt[15] = 2;
        // Dst IP 10.111.0.1
        reqPkt[16] = 10; reqPkt[17] = 111; reqPkt[18] = 0; reqPkt[19] = 1;
        // Src Port 54321 -> Dst Port 53
        reqPkt[20] = (byte) 0xD4; reqPkt[21] = 0x31;
        reqPkt[22] = 0x00; reqPkt[23] = 53;
        System.arraycopy(dnsQuery, 0, reqPkt, 28, dnsQuery.length);

        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(reqPkt, 28, dnsQuery.length);
        byte[] respDns = DnsPacketUtils.buildSinkholeResponse(reqPkt, 28, dnsQuery.length, q);
        byte[] reply = DnsPacketUtils.wrapUdpResponseIPv4(reqPkt, 20, respDns);

        // Reply src IP should be 10.111.0.1, dst IP 10.111.0.2
        assertEquals(1, reply[15]);
        assertEquals(2, reply[19]);
        // Reply src port 53, dst port 54321
        assertEquals(53, ((reply[20] & 0xFF) << 8) | (reply[21] & 0xFF));
        assertEquals(54321, ((reply[22] & 0xFF) << 8) | (reply[23] & 0xFF));
        // Non-zero IPv4 header checksum
        assertTrue((reply[10] != 0) || (reply[11] != 0));
    }
}
